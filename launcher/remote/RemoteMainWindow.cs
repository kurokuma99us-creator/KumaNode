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
    /// <summary>
    /// Remote workbench window: a connect screen (server address or pairing link), then the server's web workbench in
    /// WebView2, with a toolbar for switching servers and for the kn CLI support panel.
    /// </summary>
    internal sealed class RemoteMainWindow : Form
    {
        private const string WebView2DownloadUrl = "https://developer.microsoft.com/microsoft-edge/webview2/";

        private readonly RemoteState _state;
        private readonly Icon _appIcon;

        private readonly ToolStrip _toolbar;
        private readonly ToolStripLabel _serverLabel;
        private readonly ToolStripButton _reloadButton;
        private readonly ToolStripButton _knButton;
        private readonly ToolStripButton _browserButton;
        private readonly ToolStripButton _updateButton;

        private readonly Panel _connectPanel;
        private readonly Panel _connectCard;
        private readonly TextBox _addressBox;
        private readonly Button _connectButton;
        private readonly Button _cancelButton;
        private readonly Label _connectStatus;
        private readonly LinkLabel _webViewLink;

        private WebView2 _webView;
        private bool _webViewReady;
        private string _origin;
        private KnSupportForm _knForm;
        private bool _connecting;

        private static readonly Regex BadgeTypeRegex = new Regex(@"""type""\s*:\s*""kn-badge""", RegexOptions.CultureInvariant);
        private static readonly Regex BadgeCountRegex = new Regex(@"""count""\s*:\s*(\d{1,9})(?![\d.eE])", RegexOptions.CultureInvariant);
        private static readonly uint TaskbarButtonCreatedMsg = NativeMethods.RegisterWindowMessage("TaskbarButtonCreated");
        private int _badgeCount;
        private IntPtr _badgeHicon = IntPtr.Zero;

        public RemoteMainWindow(RemoteState state, Icon appIcon)
        {
            _state = state;
            _appIcon = appIcon;
            Text = "KumaNode 遠端工作檯";
            Icon = appIcon;
            BackColor = RemoteUi.Canvas;
            MinimumSize = new Size(760, 520);
            ApplySavedBounds();

            // ---- Toolbar ----
            _toolbar = new ToolStrip();
            _toolbar.Dock = DockStyle.Top;
            _toolbar.GripStyle = ToolStripGripStyle.Hidden;
            _toolbar.Renderer = new DarkToolStripRenderer();
            _toolbar.Font = RemoteUi.UiFont(9.25f, FontStyle.Regular);
            _toolbar.ForeColor = RemoteUi.Text;
            _toolbar.Padding = new Padding(8, 3, 8, 3);

            _serverLabel = new ToolStripLabel("未連線");
            _serverLabel.ForeColor = RemoteUi.Muted;
            _reloadButton = CreateToolButton("重新載入", delegate { ReloadWorkbench(); });
            ToolStripButton switchButton = CreateToolButton("切換伺服器…", delegate { ShowConnectPanel(null, true); });
            _knButton = CreateToolButton("kn 指令", delegate { OpenKnSupport(); });
            _browserButton = CreateToolButton("外部瀏覽器開啟", delegate { if (_origin != null) OpenExternal(_origin); });
            _updateButton = CreateToolButton("下載新版工作檯", delegate { if (_origin != null) OpenExternal(_origin + "/api/cli/KumaNodeRemote.exe"); });
            _updateButton.ForeColor = RemoteUi.Warn;
            _updateButton.Visible = false;
            _updateButton.Alignment = ToolStripItemAlignment.Right;
            ToolStripButton logsButton = CreateToolButton("日誌", delegate { OpenLogsFolder(); });
            logsButton.Alignment = ToolStripItemAlignment.Right;

            _toolbar.Items.Add(_serverLabel);
            _toolbar.Items.Add(new ToolStripSeparator());
            _toolbar.Items.Add(_reloadButton);
            _toolbar.Items.Add(switchButton);
            _toolbar.Items.Add(_knButton);
            _toolbar.Items.Add(_browserButton);
            _toolbar.Items.Add(logsButton);
            _toolbar.Items.Add(_updateButton);

            // ---- Connect screen ----
            _connectPanel = new Panel();
            _connectPanel.Dock = DockStyle.Fill;
            _connectPanel.BackColor = RemoteUi.Canvas;

            _connectCard = new Panel();
            _connectCard.Size = new Size(640, 360);
            _connectCard.BackColor = RemoteUi.Panel;

            PictureBox logo = new PictureBox();
            logo.Size = new Size(44, 44);
            logo.Location = new Point(26, 24);
            logo.SizeMode = PictureBoxSizeMode.StretchImage;
            logo.Image = TrayIconFactory.CreateLogoBitmap(96);

            Label title = RemoteUi.CreateLabel("KumaNode 遠端工作檯", RemoteUi.Text, 16f, FontStyle.Bold);
            title.Location = new Point(82, 20);
            Label subtitle = RemoteUi.CreateLabel("連到團隊的 KumaNode 伺服器，並為本機代理準備好 kn 指令", RemoteUi.Muted, 9.5f, FontStyle.Regular);
            subtitle.Location = new Point(84, 52);

            Label addressLabel = RemoteUi.CreateLabel("伺服器位址或配對連結", RemoteUi.Text, 10f, FontStyle.Bold);
            addressLabel.Location = new Point(26, 96);

            _addressBox = RemoteUi.CreateInput();
            _addressBox.Location = new Point(26, 124);
            _addressBox.Width = 588;
            _addressBox.KeyDown += delegate(object s, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    BeginConnect();
                }
            };

            Label hint = RemoteUi.CreateLabel(
                "例如 http://192.168.1.20:4886。第一次使用時，請擁有者在 設定 → 產生瀏覽器 QR 配對碼，" +
                "把配對連結（…/#pair=…）貼在這裡，連線後就會自動登入。",
                RemoteUi.Muted, 9f, FontStyle.Regular);
            hint.MaximumSize = new Size(588, 0);
            hint.Location = new Point(26, 160);

            _connectStatus = RemoteUi.CreateLabel("", RemoteUi.Text, 9.5f, FontStyle.Regular);
            _connectStatus.MaximumSize = new Size(588, 0);
            _connectStatus.Location = new Point(26, 214);

            _webViewLink = new LinkLabel();
            _webViewLink.Text = "下載 WebView2 Runtime";
            _webViewLink.AutoSize = true;
            _webViewLink.LinkColor = RemoteUi.Accent;
            _webViewLink.Font = RemoteUi.UiFont(9.5f, FontStyle.Regular);
            _webViewLink.Location = new Point(26, 262);
            _webViewLink.Visible = false;
            _webViewLink.LinkClicked += delegate { OpenExternal(WebView2DownloadUrl); };

            FlowLayoutPanel buttons = new FlowLayoutPanel();
            buttons.Location = new Point(26, 298);
            buttons.Size = new Size(588, 40);
            buttons.WrapContents = false;
            _connectButton = RemoteUi.CreateButton("連線", true);
            _connectButton.Click += delegate { BeginConnect(); };
            _cancelButton = RemoteUi.CreateButton("返回工作檯", false);
            _cancelButton.Click += delegate { ShowWorkbench(); };
            buttons.Controls.Add(_connectButton);
            buttons.Controls.Add(_cancelButton);

            _connectCard.Controls.Add(logo);
            _connectCard.Controls.Add(title);
            _connectCard.Controls.Add(subtitle);
            _connectCard.Controls.Add(addressLabel);
            _connectCard.Controls.Add(_addressBox);
            _connectCard.Controls.Add(hint);
            _connectCard.Controls.Add(_connectStatus);
            _connectCard.Controls.Add(_webViewLink);
            _connectCard.Controls.Add(buttons);
            _connectPanel.Controls.Add(_connectCard);
            _connectPanel.Resize += delegate { CenterConnectCard(); };

            Controls.Add(_connectPanel);
            Controls.Add(_toolbar);
            CenterConnectCard();
            UpdateToolbar();

            Shown += async delegate { await StartAsync(); };
        }

        private static ToolStripButton CreateToolButton(string text, EventHandler onClick)
        {
            ToolStripButton button = new ToolStripButton(text);
            button.DisplayStyle = ToolStripItemDisplayStyle.Text;
            button.ForeColor = RemoteUi.Text;
            button.Margin = new Padding(2, 1, 2, 1);
            button.Click += onClick;
            return button;
        }

        // ---------- Lifecycle ----------

        private async Task StartAsync()
        {
            if (!string.IsNullOrEmpty(_state.ServerUrl))
            {
                _addressBox.Text = _state.ServerUrl;
                await ConnectAsync(_state.ServerUrl);
            }
            else
            {
                ShowConnectPanel(null, false);
            }
        }

        private async void BeginConnect()
        {
            await ConnectAsync(_addressBox.Text);
        }

        private async Task ConnectAsync(string input)
        {
            if (_connecting) return;
            ServerAddress address;
            string error;
            if (!ServerAddress.TryParse(input, out address, out error))
            {
                ShowConnectPanel(error, _origin != null);
                return;
            }

            _connecting = true;
            _connectButton.Enabled = false;
            SetConnectStatus("正在連線 " + address.Origin + " …", RemoteUi.Text);
            try
            {
                string problem = await KnCliManager.CheckServerAsync(address.Origin);
                if (problem != null)
                {
                    ShowConnectPanel(problem, _origin != null);
                    return;
                }

                if (LauncherConfig.DetectWebView2Version() == null)
                {
                    _origin = address.Origin;
                    RememberServer(address.Origin);
                    _webViewLink.Visible = true;
                    ShowConnectPanel("這台電腦沒有 WebView2 Runtime，無法在視窗內顯示工作檯。" +
                                     "可先用工具列的「外部瀏覽器開啟」，或安裝 WebView2 後重新啟動。", false);
                    UpdateToolbar();
                    await RefreshKnStatusAsync(true);
                    return;
                }

                await EnsureWebViewAsync();
                if (!_webViewReady)
                {
                    ShowConnectPanel("桌面視窗元件初始化失敗，可改用「外部瀏覽器開啟」。", false);
                    return;
                }

                bool serverChanged = !string.Equals(_origin, address.Origin, StringComparison.OrdinalIgnoreCase);
                _origin = address.Origin;
                RememberServer(address.Origin);
                _webView.CoreWebView2.Navigate(address.Origin + "/" + address.PairFragment);
                ShowWorkbench();
                LauncherLog.Append("REMOTE", "已連線 " + address.Origin + (address.PairFragment.Length > 0 ? "（含配對碼）" : ""));
                if (serverChanged && _knForm != null && !_knForm.IsDisposed) _knForm.Close();
                await RefreshKnStatusAsync(true);
            }
            finally
            {
                _connecting = false;
                _connectButton.Enabled = true;
            }
        }

        private void RememberServer(string origin)
        {
            _state.ServerUrl = origin;
            RemoteStateStore.Save(_state);
            _addressBox.Text = origin;
        }

        // ---------- kn ----------

        /// <summary>Checks kn against the server; with <paramref name="autoUpdate"/>, silently updates an outdated kn.</summary>
        private async Task RefreshKnStatusAsync(bool autoUpdate)
        {
            if (_origin == null) return;
            string origin = _origin;
            try
            {
                KnStatus status = await KnCliManager.CheckStatusAsync(origin);
                if (autoUpdate && _state.AutoUpdateKn && status.KnInstalled && status.ServerHasKn && !status.KnUpToDate)
                {
                    LauncherLog.Append("KN", "伺服器上的 kn 已更新，正在自動更新本機 kn …");
                    try
                    {
                        await KnCliManager.InstallAsync(origin, status.ServerSha256, delegate(string line) { LauncherLog.Append("KN", line); });
                        status = await KnCliManager.CheckStatusAsync(origin);
                    }
                    catch (Exception ex)
                    {
                        LauncherLog.Append("KN", "自動更新 kn 失敗：" + ex.Message);
                    }
                }
                if (origin == _origin) ApplyKnStatus(status);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteMainWindow.RefreshKnStatusAsync", ex);
            }
        }

        private void ApplyKnStatus(KnStatus status)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<KnStatus>(ApplyKnStatus), status);
                return;
            }
            _knButton.Text = "kn 指令：" + status.Summary();
            _knButton.ForeColor = status.Ready ? RemoteUi.Ok : RemoteUi.Warn;
            _updateButton.Visible = status.RemoteClientOutdated;
        }

        private void OpenKnSupport()
        {
            if (_origin == null) return;
            if (_knForm == null || _knForm.IsDisposed)
            {
                _knForm = new KnSupportForm(_origin, _appIcon);
                _knForm.StatusChanged += ApplyKnStatus;
                // CenterParent only applies to modal dialogs; place the modeless panel over this window ourselves.
                _knForm.StartPosition = FormStartPosition.Manual;
                Rectangle area = WindowState == FormWindowState.Minimized ? RestoreBounds : Bounds;
                _knForm.Location = new Point(
                    area.Left + Math.Max(0, (area.Width - _knForm.Width) / 2),
                    area.Top + Math.Max(0, (area.Height - _knForm.Height) / 2));
                _knForm.Show(this);
            }
            else
            {
                _knForm.Activate();
            }
        }

        // ---------- Screens ----------

        private void ShowConnectPanel(string message, bool canReturn)
        {
            if (message != null) SetConnectStatus(message, RemoteUi.Error);
            else SetConnectStatus("", RemoteUi.Text);
            _cancelButton.Visible = canReturn && _webViewReady && _origin != null;
            _connectPanel.Visible = true;
            _connectPanel.BringToFront();
            _toolbar.SendToBack();
            _addressBox.Focus();
            _addressBox.SelectAll();
        }

        private void ShowWorkbench()
        {
            if (_webView == null || !_webViewReady) return;
            _connectPanel.Visible = false;
            _webView.Visible = true;
            _webView.BringToFront();
            _toolbar.SendToBack();
            _webView.Focus();
            UpdateToolbar();
        }

        private void SetConnectStatus(string text, Color color)
        {
            _connectStatus.Text = text;
            _connectStatus.ForeColor = color;
        }

        private void UpdateToolbar()
        {
            bool connected = _origin != null;
            _serverLabel.Text = connected ? "● " + _origin : "未連線";
            _serverLabel.ForeColor = connected ? RemoteUi.Ok : RemoteUi.Muted;
            _reloadButton.Enabled = connected && _webViewReady;
            _knButton.Enabled = connected;
            _browserButton.Enabled = connected;
        }

        private void ReloadWorkbench()
        {
            if (_webView == null || !_webViewReady || _origin == null) return;
            ShowWorkbench();
            string source = _webView.Source != null ? _webView.Source.ToString() : "";
            if (source.StartsWith(_origin + "/", StringComparison.OrdinalIgnoreCase)) _webView.CoreWebView2.Reload();
            else _webView.CoreWebView2.Navigate(_origin + "/");
        }

        private void CenterConnectCard()
        {
            int x = Math.Max(16, (_connectPanel.ClientSize.Width - _connectCard.Width) / 2);
            int y = Math.Max(16, (_connectPanel.ClientSize.Height - _connectCard.Height) / 2);
            _connectCard.Location = new Point(x, y);
        }

        // ---------- WebView2 ----------

        private async Task EnsureWebViewAsync()
        {
            if (_webViewReady) return;
            try
            {
                Directory.CreateDirectory(RemotePaths.WebViewDir());
                if (_webView == null)
                {
                    _webView = new WebView2();
                    _webView.Dock = DockStyle.Fill;
                    _webView.Visible = false;
                    _webView.DefaultBackgroundColor = RemoteUi.Canvas;
                    Controls.Add(_webView);
                }
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, RemotePaths.WebViewDir());
                await _webView.EnsureCoreWebView2Async(env);

                CoreWebView2 core = _webView.CoreWebView2;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    if (string.IsNullOrEmpty(e.Uri)) return;
                    e.Handled = true;
                    OpenExternal(e.Uri);
                };
                core.WebMessageReceived += OnWebMessageReceived;
                core.NavigationStarting += delegate { SetBadgeCount(0); };
                core.DocumentTitleChanged += delegate
                {
                    Text = string.IsNullOrEmpty(core.DocumentTitle) ? "KumaNode 遠端工作檯" : core.DocumentTitle + " · 遠端";
                };
                core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs args)
                {
                    LauncherLog.Append("WEBVIEW", "渲染進程異常：" + args.ProcessFailedKind);
                    try { core.Reload(); } catch (Exception ex) { LauncherLog.Debug("RemoteMainWindow.Reload", ex); }
                };
                _webViewReady = true;
            }
            catch (Exception ex)
            {
                LauncherLog.Append("ERROR", "初始化 WebView2 失敗：" + ex.Message);
                _webViewReady = false;
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            string raw;
            try { raw = args.TryGetWebMessageAsString(); }
            catch (Exception) { return; }
            if (string.IsNullOrEmpty(raw) || raw.Length > 512) return;
            if (!BadgeTypeRegex.IsMatch(raw)) return;
            Match m = BadgeCountRegex.Match(raw);
            int count;
            if (!m.Success || !int.TryParse(m.Groups[1].Value, out count) || count < 0) return;
            SetBadgeCount(count);
        }

        private void SetBadgeCount(int count)
        {
            if (IsDisposed) return;
            if (count < 0) count = 0;
            if (count == _badgeCount) return;
            _badgeCount = count;
            ApplyTaskbarOverlay();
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
                LauncherLog.Debug("RemoteMainWindow.ApplyTaskbarOverlay", ex);
            }
            finally
            {
                if (previous != IntPtr.Zero && previous != _badgeHicon) NativeMethods.DestroyIcon(previous);
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetTitleBarDarkMode(Handle, true);
        }

        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);
            if (TaskbarButtonCreatedMsg != 0 && (uint)m.Msg == TaskbarButtonCreatedMsg) ApplyTaskbarOverlay();
        }

        // ---------- Window ----------

        public void ShowAndFocus()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(ShowAndFocus));
                return;
            }
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) NativeMethods.ShowWindow(Handle, NativeMethods.SW_RESTORE);
            Activate();
            NativeMethods.SetForegroundWindow(Handle);
        }

        private void ApplySavedBounds()
        {
            int w = _state.WindowWidth.HasValue ? Math.Max(760, _state.WindowWidth.Value) : 1360;
            int h = _state.WindowHeight.HasValue ? Math.Max(520, _state.WindowHeight.Value) : 860;
            Size = new Size(w, h);
            StartPosition = FormStartPosition.CenterScreen;
            if (_state.WindowX.HasValue && _state.WindowY.HasValue)
            {
                Rectangle rect = new Rectangle(_state.WindowX.Value, _state.WindowY.Value, w, h);
                if (LauncherConfig.IsBoundsVisibleOnAnyScreen(rect))
                {
                    StartPosition = FormStartPosition.Manual;
                    Location = rect.Location;
                }
            }
            if (_state.WindowMaximized) WindowState = FormWindowState.Maximized;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            try
            {
                Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                if (bounds.Width >= 320 && bounds.Height >= 240)
                {
                    _state.WindowX = bounds.X;
                    _state.WindowY = bounds.Y;
                    _state.WindowWidth = bounds.Width;
                    _state.WindowHeight = bounds.Height;
                }
                _state.WindowMaximized = WindowState == FormWindowState.Maximized;
                RemoteStateStore.Save(_state);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteMainWindow.OnFormClosing", ex);
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (_badgeHicon != IntPtr.Zero)
            {
                NativeMethods.DestroyIcon(_badgeHicon);
                _badgeHicon = IntPtr.Zero;
            }
            base.Dispose(disposing);
        }

        private static void OpenExternal(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteMainWindow.OpenExternal", ex);
            }
        }

        private static void OpenLogsFolder()
        {
            try
            {
                Directory.CreateDirectory(RemotePaths.LogsDir());
                Process.Start(new ProcessStartInfo(RemotePaths.LogsDir()) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteMainWindow.OpenLogsFolder", ex);
            }
        }
    }
}
