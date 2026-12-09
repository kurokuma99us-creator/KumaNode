using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace KumaNodeLauncher
{
    internal sealed class MainWindow : Form
    {
        private readonly string _projectRoot;
        private readonly ProcessSupervisor _supervisor;
        private readonly LauncherState _state;

        private readonly Panel _splashPanel;
        private readonly Panel _splashCard;
        private readonly PictureBox _logoBox;
        private readonly Label _titleLabel;
        private readonly Label _subtitleLabel;
        private readonly Label _statusLabel;
        private readonly ProgressBar _progressBar;
        private readonly TextBox _splashLog;
        private readonly FlowLayoutPanel _errorActions;
        private readonly Button _retryButton;
        private readonly Button _changePortButton;
        private readonly Button _openLogButton;
        private readonly Button _openBrowserButton;

        private WebView2 _webView;
        private CoreWebView2Environment _webViewEnv;
        private bool _webViewInitialized;
        private bool _webViewInitializing;

        private static readonly Regex BadgeTypeRegex = new Regex(@"""type""\s*:\s*""kn-badge""", RegexOptions.CultureInvariant);
        private static readonly Regex BadgeCountRegex = new Regex(@"""count""\s*:\s*(\d{1,9})(?![\d.eE])", RegexOptions.CultureInvariant);
        private static readonly uint TaskbarButtonCreatedMsg = NativeMethods.RegisterWindowMessage("TaskbarButtonCreated");
        private int _badgeCount;
        private IntPtr _badgeHicon = IntPtr.Zero;

        public bool AllowRealClose { get; set; }

        public event Action RetryRequested;
        public event Action ChangePortRequested;
        public event Action OpenLogsRequested;
        public event Action OpenBrowserRequested;
        public event Action HiddenToTray;
        public event Action<int> BadgeCountChanged;

        public int BadgeCount { get { return _badgeCount; } }

        public MainWindow(string projectRoot, ProcessSupervisor supervisor, LauncherState state, Icon appIcon)
        {
            _projectRoot = projectRoot;
            _supervisor = supervisor;
            _state = state;

            Text = "KumaNode";
            Icon = appIcon;
            MinimumSize = new Size(760, 520);
            BackColor = Color.FromArgb(27, 32, 41); // Dusk Slate canvas #1b2029
            ApplySavedBounds();

            _splashPanel = new Panel();
            _splashPanel.Dock = DockStyle.Fill;
            _splashPanel.BackColor = Color.FromArgb(27, 32, 41);

            _splashCard = new Panel();
            _splashCard.Size = new Size(640, 396);
            _splashCard.BackColor = Color.FromArgb(36, 43, 56); // Dusk Slate panel #242b38

            _logoBox = new PictureBox();
            _logoBox.Size = new Size(44, 44);
            _logoBox.Location = new Point(26, 24);
            _logoBox.SizeMode = PictureBoxSizeMode.StretchImage;
            _logoBox.Image = TrayIconFactory.CreateLogoBitmap(96);

            _titleLabel = new Label();
            _titleLabel.Text = "KumaNode";
            _titleLabel.Font = new Font("Segoe UI", 17f, FontStyle.Bold);
            _titleLabel.ForeColor = Color.FromArgb(231, 237, 246);
            _titleLabel.AutoSize = true;
            _titleLabel.Location = new Point(82, 20);

            _subtitleLabel = new Label();
            _subtitleLabel.Text = "統一節點專案控制面 · Windows 桌面應用";
            _subtitleLabel.Font = new Font("Microsoft JhengHei UI", 9.5f, FontStyle.Regular);
            _subtitleLabel.ForeColor = Color.FromArgb(141, 153, 174);
            _subtitleLabel.AutoSize = true;
            _subtitleLabel.Location = new Point(84, 52);

            _statusLabel = new Label();
            _statusLabel.Text = "正在初始化…";
            _statusLabel.Font = new Font("Microsoft JhengHei UI", 10f, FontStyle.Bold);
            _statusLabel.ForeColor = Color.FromArgb(231, 237, 246);
            _statusLabel.AutoSize = false;
            _statusLabel.Size = new Size(588, 26);
            _statusLabel.Location = new Point(26, 88);

            _progressBar = new ProgressBar();
            _progressBar.Style = ProgressBarStyle.Marquee;
            _progressBar.MarqueeAnimationSpeed = 24;
            _progressBar.Size = new Size(588, 8);
            _progressBar.Location = new Point(26, 120);

            _splashLog = new TextBox();
            _splashLog.Multiline = true;
            _splashLog.ReadOnly = true;
            _splashLog.ScrollBars = ScrollBars.Vertical;
            _splashLog.BorderStyle = BorderStyle.FixedSingle;
            _splashLog.BackColor = Color.FromArgb(23, 28, 36);
            _splashLog.ForeColor = Color.FromArgb(188, 198, 216);
            _splashLog.Font = new Font("Consolas", 8.75f, FontStyle.Regular);
            _splashLog.Size = new Size(588, 182);
            _splashLog.Location = new Point(26, 142);

            _errorActions = new FlowLayoutPanel();
            _errorActions.Location = new Point(26, 336);
            _errorActions.Size = new Size(588, 38);
            _errorActions.Visible = false;
            _errorActions.WrapContents = false;

            _retryButton = CreateButton("重試啟動", true);
            _retryButton.Click += delegate { if (RetryRequested != null) RetryRequested(); };

            _changePortButton = CreateButton("修改連接埠…", false);
            _changePortButton.Click += delegate { if (ChangePortRequested != null) ChangePortRequested(); };

            _openLogButton = CreateButton("檢視日誌", false);
            _openLogButton.Click += delegate { if (OpenLogsRequested != null) OpenLogsRequested(); };

            _openBrowserButton = CreateButton("外部瀏覽器開啟", false);
            _openBrowserButton.Click += delegate { if (OpenBrowserRequested != null) OpenBrowserRequested(); };

            _errorActions.Controls.Add(_retryButton);
            _errorActions.Controls.Add(_changePortButton);
            _errorActions.Controls.Add(_openLogButton);
            _errorActions.Controls.Add(_openBrowserButton);

            _splashCard.Controls.Add(_logoBox);
            _splashCard.Controls.Add(_titleLabel);
            _splashCard.Controls.Add(_subtitleLabel);
            _splashCard.Controls.Add(_statusLabel);
            _splashCard.Controls.Add(_progressBar);
            _splashCard.Controls.Add(_splashLog);
            _splashCard.Controls.Add(_errorActions);

            _splashPanel.Controls.Add(_splashCard);
            _splashPanel.Resize += delegate { CenterSplashCard(); };
            Controls.Add(_splashPanel);
            CenterSplashCard();

            _supervisor.LogReceived += OnLogReceived;
            _supervisor.PhaseChanged += OnPhaseChanged;
        }

        private static Button CreateButton(string text, bool primary)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.AutoSize = true;
            btn.MinimumSize = new Size(102, 32);
            btn.Padding = new Padding(10, 0, 10, 0);
            btn.Margin = new Padding(0, 0, 8, 0);
            btn.FlatStyle = FlatStyle.Flat;
            btn.Cursor = Cursors.Hand;
            if (primary)
            {
                btn.BackColor = Color.FromArgb(122, 162, 247);
                btn.ForeColor = Color.FromArgb(17, 24, 39);
                btn.FlatAppearance.BorderColor = Color.FromArgb(122, 162, 247);
            }
            else
            {
                btn.BackColor = Color.FromArgb(45, 54, 70);
                btn.ForeColor = Color.FromArgb(231, 237, 246);
                btn.FlatAppearance.BorderColor = Color.FromArgb(72, 86, 112);
            }
            return btn;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetTitleBarDarkMode(Handle, true);
        }

        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);
            // Taskbar button is (re)created when the window is shown again or Explorer restarts; overlay must be reapplied.
            if (TaskbarButtonCreatedMsg != 0 && (uint)m.Msg == TaskbarButtonCreatedMsg)
            {
                ApplyTaskbarOverlay();
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            string raw;
            try { raw = args.TryGetWebMessageAsString(); }
            catch (Exception) { return; } // not a string message
            if (string.IsNullOrEmpty(raw) || raw.Length > 512) return;
            if (!BadgeTypeRegex.IsMatch(raw)) return;
            Match m = BadgeCountRegex.Match(raw);
            int count;
            if (!m.Success || !int.TryParse(m.Groups[1].Value, out count) || count < 0) return;
            SetBadgeCount(count);
        }

        public void SetBadgeCount(int count)
        {
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<int>(SetBadgeCount), count); }
                catch (Exception ex) { LauncherLog.Debug("MainWindow.SetBadgeCount", ex); }
                return;
            }
            if (IsDisposed) return;
            if (count < 0) count = 0;
            if (count == _badgeCount) return;
            _badgeCount = count;
            ApplyTaskbarOverlay();
            if (BadgeCountChanged != null) BadgeCountChanged(count);
        }

        private void ApplyTaskbarOverlay()
        {
            if (IsDisposed || !IsHandleCreated) return;
            IntPtr previous = _badgeHicon;
            try
            {
                if (_badgeCount <= 0)
                {
                    _badgeHicon = IntPtr.Zero;
                    NativeMethods.SetTaskbarOverlay(Handle, IntPtr.Zero, null);
                }
                else
                {
                    _badgeHicon = TrayIconFactory.CreateBadgeHicon(_badgeCount);
                    NativeMethods.SetTaskbarOverlay(Handle, _badgeHicon, _badgeCount + " 項待處理");
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("MainWindow.ApplyTaskbarOverlay", ex);
            }
            finally
            {
                if (previous != IntPtr.Zero && previous != _badgeHicon) NativeMethods.DestroyIcon(previous);
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            PersistWindowGeometry();
            if (!AllowRealClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                if (HiddenToTray != null) HiddenToTray();
                return;
            }
            base.OnFormClosing(e);
        }

        private void ApplySavedBounds()
        {
            int w = _state.WindowWidth.HasValue ? Math.Max(760, _state.WindowWidth.Value) : 1360;
            int h = _state.WindowHeight.HasValue ? Math.Max(520, _state.WindowHeight.Value) : 860;
            Size = new Size(w, h);
            if (_state.WindowX.HasValue && _state.WindowY.HasValue)
            {
                Rectangle rect = new Rectangle(_state.WindowX.Value, _state.WindowY.Value, w, h);
                if (LauncherConfig.IsBoundsVisibleOnAnyScreen(rect))
                {
                    StartPosition = FormStartPosition.Manual;
                    Location = rect.Location;
                }
                else
                {
                    StartPosition = FormStartPosition.CenterScreen;
                }
            }
            else
            {
                StartPosition = FormStartPosition.CenterScreen;
            }
            if (_state.WindowMaximized) WindowState = FormWindowState.Maximized;
        }

        public void PersistWindowGeometry()
        {
            try
            {
                bool maximized = (WindowState == FormWindowState.Maximized);
                Rectangle bounds = (WindowState == FormWindowState.Normal) ? Bounds : RestoreBounds;
                if (bounds.Width >= 320 && bounds.Height >= 240)
                {
                    _state.WindowX = bounds.X;
                    _state.WindowY = bounds.Y;
                    _state.WindowWidth = bounds.Width;
                    _state.WindowHeight = bounds.Height;
                }
                _state.WindowMaximized = maximized;
                LauncherConfig.SaveState(_projectRoot, _state);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("MainWindow.PersistWindowGeometry", ex);
            }
        }

        private void CenterSplashCard()
        {
            int x = Math.Max(16, (_splashPanel.ClientSize.Width - _splashCard.Width) / 2);
            int y = Math.Max(16, (_splashPanel.ClientSize.Height - _splashCard.Height) / 2);
            _splashCard.Location = new Point(x, y);
        }

        public void ShowAndFocus()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(ShowAndFocus));
                return;
            }
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized)
            {
                NativeMethods.ShowWindow(Handle, NativeMethods.SW_RESTORE);
            }
            Activate();
            NativeMethods.SetForegroundWindow(Handle);
        }

        private void OnLogReceived(string line)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(delegate
                {
                    if (IsDisposed) return;
                    if (_splashLog.TextLength > 24000)
                    {
                        _splashLog.Text = _splashLog.Text.Substring(_splashLog.TextLength - 12000);
                    }
                    _splashLog.AppendText(line + Environment.NewLine);
                }));
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("MainWindow.OnLogReceived", ex);
            }
        }

        private void OnPhaseChanged(ServicePhase phase, string message)
        {
            if (IsDisposed || !IsHandleCreated) return;
            if (phase == ServicePhase.Running) return;
            SetBadgeCount(0);
            ShowSplashForPhase(message, phase == ServicePhase.Error);
        }

        public void ShowSplashForPhase(string statusMessage, bool isError)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<string, bool>(ShowSplashForPhase), statusMessage, isError);
                return;
            }
            _statusLabel.Text = isError && !string.IsNullOrEmpty(_supervisor.LastError)
                ? "啟動失敗：" + _supervisor.LastError.Split(new char[] { '\r', '\n' })[0]
                : statusMessage;
            _statusLabel.ForeColor = isError ? Color.FromArgb(239, 120, 136) : Color.FromArgb(231, 237, 246);
            _progressBar.Visible = !isError;
            _errorActions.Visible = isError;
            _changePortButton.Visible = isError && _supervisor.PortConflictDetected;
            _openBrowserButton.Visible = isError && (!_supervisor.WebView2Available || _supervisor.PortConflictDetected);
            _splashPanel.Visible = true;
            _splashPanel.BringToFront();
        }

        public async Task NavigateToWorkspaceAsync()
        {
            if (IsDisposed) return;
            if (!_supervisor.WebView2Available)
            {
                ShowSplashForPhase("未偵測到 WebView2 Runtime，請點擊下方按鈕以瀏覽器開啟 KumaNode。", true);
                return;
            }
            await EnsureWebViewInitializedAsync();
            if (_webView == null || _webView.CoreWebView2 == null) return;

            _webView.CoreWebView2.Navigate(_supervisor.BaseUrl);
            _webView.Visible = true;
            _splashPanel.Visible = false;
            _webView.BringToFront();
            _webView.Focus();
        }

        private async Task EnsureWebViewInitializedAsync()
        {
            if (_webViewInitialized || _webViewInitializing) return;
            _webViewInitializing = true;
            try
            {
                string userDataDir = Path.Combine(LauncherConfig.GetDataDirectory(_projectRoot), "webview2");
                Directory.CreateDirectory(userDataDir);

                _webView = new WebView2();
                _webView.Dock = DockStyle.Fill;
                _webView.Visible = false;
                _webView.DefaultBackgroundColor = Color.FromArgb(27, 32, 41);
                Controls.Add(_webView);

                _webViewEnv = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                await _webView.EnsureCoreWebView2Async(_webViewEnv);

                CoreWebView2 core = _webView.CoreWebView2;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.NewWindowRequested += OnNewWindowRequested;
                core.WebMessageReceived += OnWebMessageReceived;
                core.NavigationStarting += delegate { SetBadgeCount(0); };
                core.DocumentTitleChanged += delegate
                {
                    Text = string.IsNullOrEmpty(core.DocumentTitle) ? "KumaNode" : core.DocumentTitle;
                };
                core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs args)
                {
                    _supervisor.AppendLog("WEBVIEW", "渲染進程異常：" + args.ProcessFailedKind);
                    if (_supervisor.Phase == ServicePhase.Running)
                    {
                        try { core.Reload(); } catch (Exception ex) { LauncherLog.Debug("MainWindow.Reload", ex); }
                    }
                };
                _webViewInitialized = true;
            }
            catch (Exception ex)
            {
                _supervisor.AppendLog("ERROR", "初始化 WebView2 失敗：" + ex.Message);
                ShowSplashForPhase("桌面視窗元件初始化失敗，可點擊下方按鈕改用外部瀏覽器開啟。", true);
            }
            finally
            {
                _webViewInitializing = false;
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            if (string.IsNullOrEmpty(e.Uri)) return;
            e.Handled = true;
            try
            {
                Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("MainWindow.OnNewWindowRequested", ex);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _supervisor.LogReceived -= OnLogReceived;
                _supervisor.PhaseChanged -= OnPhaseChanged;
            }
            if (_badgeHicon != IntPtr.Zero)
            {
                NativeMethods.DestroyIcon(_badgeHicon);
                _badgeHicon = IntPtr.Zero;
            }
            base.Dispose(disposing);
        }
    }
}
