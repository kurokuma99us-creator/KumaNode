using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly string _projectRoot;
        private readonly string _exePath;
        private readonly string _pipeName;
        private readonly LauncherState _state;
        private readonly ProcessSupervisor _supervisor;

        private readonly Icon _iconRunning;
        private readonly Icon _iconStarting;
        private readonly Icon _iconError;

        private readonly NotifyIcon _trayIcon;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _autoStartItem;

        private readonly MainWindow _mainWindow;
        private LogWindow _logWindow;
        private CancellationTokenSource _pipeCts;
        private bool _exiting;

        public TrayAppContext(string projectRoot, string exePath, string pipeName, bool autostart)
        {
            _projectRoot = projectRoot;
            _exePath = exePath;
            _pipeName = pipeName;

            _state = LauncherConfig.LoadState(projectRoot);
            _supervisor = new ProcessSupervisor(projectRoot);

            _iconRunning = TrayIconFactory.CreateStatusIcon(TrayVisualState.Running);
            _iconStarting = TrayIconFactory.CreateStatusIcon(TrayVisualState.Starting);
            _iconError = TrayIconFactory.CreateStatusIcon(TrayVisualState.Error);

            _mainWindow = new MainWindow(projectRoot, _supervisor, _state, _iconRunning);
            IntPtr ensuredHandle = _mainWindow.Handle;
            _mainWindow.RetryRequested += delegate { TriggerRestart(false); };
            _mainWindow.ChangePortRequested += OpenChangePortDialog;
            _mainWindow.OpenLogsRequested += OpenLogWindow;
            _mainWindow.OpenBrowserRequested += OpenInExternalBrowser;
            _mainWindow.HiddenToTray += OnWindowHiddenToTray;
            _mainWindow.BadgeCountChanged += delegate { UpdateRunningTooltip(); };

            ContextMenuStrip menu = new ContextMenuStrip();
            _statusItem = new ToolStripMenuItem("狀態：正在初始化…");
            _statusItem.Enabled = false;

            ToolStripMenuItem openWinItem = new ToolStripMenuItem("打開 KumaNode 視窗");
            openWinItem.Font = new Font(openWinItem.Font, FontStyle.Bold);
            openWinItem.Click += delegate { _mainWindow.ShowAndFocus(); };

            ToolStripMenuItem openBrowserItem = new ToolStripMenuItem("在外部瀏覽器開啟");
            openBrowserItem.Click += delegate { OpenInExternalBrowser(); };

            ToolStripMenuItem logsItem = new ToolStripMenuItem("檢視執行日誌");
            logsItem.Click += delegate { OpenLogWindow(); };

            ToolStripMenuItem restartItem = new ToolStripMenuItem("重新啟動服務");
            restartItem.Click += delegate { TriggerRestart(false); };

            ToolStripMenuItem rebuildItem = new ToolStripMenuItem("重新建置並重啟");
            rebuildItem.Click += delegate { TriggerRestart(true); };

            ToolStripMenuItem linkCliItem = new ToolStripMenuItem("安裝／更新全域 kn 命令");
            linkCliItem.Click += delegate { Task.Run(delegate { return _supervisor.InstallGlobalCliAsync(); }); };

            ToolStripMenuItem portItem = new ToolStripMenuItem("修改連接埠…");
            portItem.Click += delegate { OpenChangePortDialog(); };

            _autoStartItem = new ToolStripMenuItem("開機自動啟動");
            _autoStartItem.Checked = LauncherConfig.IsAutoStartEnabled(_exePath);
            _autoStartItem.Click += ToggleAutoStart;

            ToolStripMenuItem exitItem = new ToolStripMenuItem("退出 KumaNode");
            exitItem.Click += delegate { TriggerExit(); };

            menu.Items.Add(_statusItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(openWinItem);
            menu.Items.Add(openBrowserItem);
            menu.Items.Add(logsItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(restartItem);
            menu.Items.Add(rebuildItem);
            menu.Items.Add(linkCliItem);
            menu.Items.Add(portItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_autoStartItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exitItem);

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = _iconStarting;
            _trayIcon.Text = "KumaNode · 啟動中";
            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { _mainWindow.ShowAndFocus(); };
            _trayIcon.BalloonTipClicked += delegate
            {
                if (_supervisor.Phase == ServicePhase.Error) OpenLogWindow();
                else _mainWindow.ShowAndFocus();
            };

            _supervisor.PhaseChanged += OnPhaseChanged;
            _supervisor.BalloonRequested += OnBalloonRequested;
            _supervisor.ServerReady += OnServerReady;

            StartPipeListener();

            if (!autostart)
            {
                _mainWindow.ShowAndFocus();
            }

            Task.Run(delegate { return _supervisor.StartAsync(); });
        }

        private void OnWindowHiddenToTray()
        {
            if (!_state.MinimizeHintShown)
            {
                _state.MinimizeHintShown = true;
                LauncherConfig.SaveState(_projectRoot, _state);
                ShowBalloon("KumaNode 仍在背景執行", "服務與 kn CLI 持續保持連線，雙擊系統托盤圖示可隨時開啟視窗。", false);
            }
        }

        private void OnPhaseChanged(ServicePhase phase, string message)
        {
            PostToUi(delegate
            {
                if (_exiting) return;
                _statusItem.Text = "狀態：" + message;
                if (phase == ServicePhase.Running)
                {
                    _trayIcon.Icon = _iconRunning;
                    UpdateRunningTooltip();
                }
                else if (phase == ServicePhase.Error)
                {
                    _trayIcon.Icon = _iconError;
                    _trayIcon.Text = "KumaNode · 啟動失敗";
                }
                else
                {
                    _trayIcon.Icon = _iconStarting;
                    _trayIcon.Text = ClampTooltip("KumaNode · " + message);
                }
            });
        }

        private void UpdateRunningTooltip()
        {
            if (_exiting || _supervisor.Phase != ServicePhase.Running) return;
            int count = _mainWindow.BadgeCount;
            _trayIcon.Text = count > 0
                ? ClampTooltip(string.Format("KumaNode · {0} 項待處理 (:{1})", count, _supervisor.Port))
                : ClampTooltip(string.Format("KumaNode · 執行中 (:{0})", _supervisor.Port));
        }

        private void OnBalloonRequested(string title, string message, bool isError)
        {
            PostToUi(delegate { ShowBalloon(title, message, isError); });
        }

        private void OnServerReady()
        {
            PostToUi(async delegate
            {
                if (_exiting) return;
                await _mainWindow.NavigateToWorkspaceAsync();
            });
        }

        private void TriggerRestart(bool rebuild)
        {
            _mainWindow.ShowAndFocus();
            Task.Run(delegate { return _supervisor.RestartAsync(rebuild); });
        }

        private void OpenChangePortDialog()
        {
            using (PortDialog dialog = new PortDialog(_supervisor.Port, _iconRunning))
            {
                if (dialog.ShowDialog(_mainWindow) == DialogResult.OK)
                {
                    LauncherConfig.SavePortToDotEnv(_projectRoot, dialog.SelectedPort);
                    _supervisor.AppendLog("LAUNCHER", "已更新 .env 連接埠為 " + dialog.SelectedPort);
                    TriggerRestart(false);
                }
            }
        }

        private void OpenInExternalBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo(_supervisor.BaseUrl) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("TrayAppContext.OpenInExternalBrowser", ex);
            }
        }

        private void OpenLogWindow()
        {
            if (_logWindow == null || _logWindow.IsDisposed)
            {
                _logWindow = new LogWindow(_supervisor, _iconRunning);
            }
            _logWindow.Show();
            _logWindow.BringToFront();
            _logWindow.Activate();
        }

        private void ToggleAutoStart(object sender, EventArgs e)
        {
            bool next = !_autoStartItem.Checked;
            LauncherConfig.SetAutoStart(_exePath, next);
            _autoStartItem.Checked = LauncherConfig.IsAutoStartEnabled(_exePath);
        }

        private async void TriggerExit()
        {
            if (_exiting) return;
            _exiting = true;
            _trayIcon.Visible = false;
            if (_pipeCts != null)
            {
                try { _pipeCts.Cancel(); } catch (Exception ex) { LauncherLog.Debug("TrayAppContext.CancelPipe", ex); }
            }
            await _supervisor.StopAsync();
            _supervisor.Dispose();
            _mainWindow.AllowRealClose = true;
            _mainWindow.Close();
            if (_logWindow != null && !_logWindow.IsDisposed) _logWindow.Close();
            ExitThread();
        }

        private void StartPipeListener()
        {
            _pipeCts = new CancellationTokenSource();
            CancellationToken ct = _pipeCts.Token;
            Task.Run(async delegate
            {
                while (!ct.IsCancellationRequested)
                {
                    bool failed = false;
                    try
                    {
                        using (NamedPipeServerStream server = new NamedPipeServerStream(_pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous))
                        {
                            await Task.Factory.FromAsync(server.BeginWaitForConnection, server.EndWaitForConnection, null).ConfigureAwait(false);
                            using (StreamReader reader = new StreamReader(server, Encoding.UTF8))
                            {
                                string cmd = await reader.ReadLineAsync().ConfigureAwait(false);
                                if (string.Equals(cmd, "SHOW", StringComparison.OrdinalIgnoreCase))
                                {
                                    PostToUi(delegate { _mainWindow.ShowAndFocus(); });
                                }
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        LauncherLog.Debug("TrayAppContext.PipeListener", ex);
                        failed = true;
                    }
                    if (failed && !ct.IsCancellationRequested)
                    {
                        await Task.Delay(300).ConfigureAwait(false);
                    }
                }
            });
        }

        private void ShowBalloon(string title, string message, bool isError)
        {
            if (_exiting) return;
            _trayIcon.ShowBalloonTip(3500, title, message, isError ? ToolTipIcon.Error : ToolTipIcon.Info);
        }

        private void PostToUi(Action action)
        {
            if (_mainWindow.IsDisposed || !_mainWindow.IsHandleCreated) return;
            try { _mainWindow.BeginInvoke(action); }
            catch (Exception ex) { LauncherLog.Debug("TrayAppContext.PostToUi", ex); }
        }

        private static string ClampTooltip(string text)
        {
            return text.Length > 63 ? text.Substring(0, 62) + "…" : text;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                _iconRunning.Dispose();
                _iconStarting.Dispose();
                _iconError.Dispose();
                _supervisor.Dispose();
                if (_pipeCts != null) _pipeCts.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
