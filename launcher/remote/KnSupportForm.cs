using System;
using System.Diagnostics;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    /// <summary>
    /// "kn 指令" window: shows whether Node.js, Git, kn, PATH and the kn login are in order for the connected server,
    /// and installs / updates / logs in kn or opens a ready terminal.
    /// </summary>
    internal sealed class KnSupportForm : Form
    {
        private readonly string _origin;
        private readonly TableLayoutPanel _rows;
        private readonly Button _installButton;
        private readonly Button _nodeButton;
        private readonly Button _terminalButton;
        private readonly Button _refreshButton;
        private readonly TextBox _tokenBox;
        private readonly Button _loginButton;
        private readonly TextBox _output;
        private KnStatus _status;
        private bool _busy;

        public event Action<KnStatus> StatusChanged;

        public KnSupportForm(string origin, Icon icon)
        {
            _origin = origin;
            Text = "kn 指令 · " + origin;
            Icon = icon;
            BackColor = RemoteUi.Canvas;
            ForeColor = RemoteUi.Text;
            Font = RemoteUi.UiFont(9.5f, FontStyle.Regular);
            StartPosition = FormStartPosition.CenterParent;
            Size = new Size(760, 640);
            MinimumSize = new Size(640, 540);

            FlowLayoutPanel root = new FlowLayoutPanel();
            root.Dock = DockStyle.Fill;
            root.FlowDirection = FlowDirection.TopDown;
            root.WrapContents = false;
            root.Padding = new Padding(18);
            root.AutoScroll = true;

            Label intro = RemoteUi.CreateLabel(
                "本機的代理透過 kn 指令和伺服器溝通。這裡檢查 kn 需要的東西，並幫你安裝、更新和登入。",
                RemoteUi.Muted, 9.5f, FontStyle.Regular);
            intro.MaximumSize = new Size(700, 0);
            intro.Margin = new Padding(0, 0, 0, 12);
            root.Controls.Add(intro);

            _rows = new TableLayoutPanel();
            _rows.ColumnCount = 2;
            _rows.AutoSize = true;
            _rows.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 120));
            _rows.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 580));
            _rows.Margin = new Padding(0, 0, 0, 12);
            root.Controls.Add(_rows);

            FlowLayoutPanel actions = new FlowLayoutPanel();
            actions.AutoSize = true;
            actions.WrapContents = true;
            actions.MaximumSize = new Size(700, 0);
            actions.Margin = new Padding(0, 0, 0, 14);
            _installButton = RemoteUi.CreateButton("安裝 kn", true);
            _installButton.Click += async delegate { await InstallAsync(false); };
            _nodeButton = RemoteUi.CreateButton("下載 Node.js", false);
            _nodeButton.Click += delegate { OpenUrl("https://nodejs.org/"); };
            _terminalButton = RemoteUi.CreateButton("開啟終端機", false);
            _terminalButton.Click += delegate { OpenTerminal(); };
            _refreshButton = RemoteUi.CreateButton("重新檢查", false);
            _refreshButton.Click += async delegate { await RefreshAsync(); };
            actions.Controls.Add(_installButton);
            actions.Controls.Add(_nodeButton);
            actions.Controls.Add(_terminalButton);
            actions.Controls.Add(_refreshButton);
            root.Controls.Add(actions);

            Label loginTitle = RemoteUi.CreateLabel("登入 kn", RemoteUi.Text, 10.5f, FontStyle.Bold);
            root.Controls.Add(loginTitle);
            Label loginHint = RemoteUi.CreateLabel(
                "貼上擁有者發給你的 CLI Token（設定 → 發放 CLI Token）。Token 只存在這台電腦的 ~/.kumanode/config.json。",
                RemoteUi.Muted, 9f, FontStyle.Regular);
            loginHint.MaximumSize = new Size(700, 0);
            loginHint.Margin = new Padding(0, 4, 0, 6);
            root.Controls.Add(loginHint);

            FlowLayoutPanel loginRow = new FlowLayoutPanel();
            loginRow.AutoSize = true;
            loginRow.WrapContents = false;
            loginRow.Margin = new Padding(0, 0, 0, 14);
            _tokenBox = RemoteUi.CreateInput();
            _tokenBox.Width = 520;
            _tokenBox.UseSystemPasswordChar = true;
            _tokenBox.Margin = new Padding(0, 3, 8, 0);
            _loginButton = RemoteUi.CreateButton("登入", true);
            _loginButton.Click += async delegate { await LoginAsync(); };
            loginRow.Controls.Add(_tokenBox);
            loginRow.Controls.Add(_loginButton);
            root.Controls.Add(loginRow);

            _output = new TextBox();
            _output.Multiline = true;
            _output.ReadOnly = true;
            _output.ScrollBars = ScrollBars.Vertical;
            _output.BorderStyle = BorderStyle.FixedSingle;
            _output.BackColor = RemoteUi.Well;
            _output.ForeColor = Color.FromArgb(188, 198, 216);
            _output.Font = new Font("Consolas", 9f, FontStyle.Regular);
            _output.Size = new Size(700, 130);
            root.Controls.Add(_output);

            Controls.Add(root);
            AcceptButton = _loginButton;
            Shown += async delegate { await RefreshAsync(); };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetTitleBarDarkMode(Handle, true);
        }

        private void Log(string line)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                BeginInvoke(new Action<string>(Log), line);
                return;
            }
            _output.AppendText(string.Format("[{0:HH:mm:ss}] {1}{2}", DateTime.Now, line, Environment.NewLine));
            LauncherLog.Append("KN", line);
        }

        private void SetBusy(bool busy)
        {
            _busy = busy;
            _installButton.Enabled = !busy;
            _loginButton.Enabled = !busy;
            _refreshButton.Enabled = !busy;
            UseWaitCursor = busy;
        }

        public async Task RefreshAsync()
        {
            if (_busy) return;
            SetBusy(true);
            try
            {
                _status = await KnCliManager.CheckStatusAsync(_origin);
                Render(_status);
                if (StatusChanged != null) StatusChanged(_status);
            }
            catch (Exception ex)
            {
                Log("檢查失敗：" + ex.Message);
            }
            finally
            {
                SetBusy(false);
            }
        }

        private void Render(KnStatus s)
        {
            _rows.SuspendLayout();
            _rows.Controls.Clear();
            _rows.RowStyles.Clear();

            AddRow("伺服器", s.ManifestError == null, s.ManifestError ?? s.Origin);

            AddRow("Node.js", s.NodeOk,
                s.NodePath == null
                    ? "找不到 Node.js。kn 需要 Node.js " + s.MinNodeMajor + " 以上，請先安裝。"
                    : (s.NodeOk
                        ? s.NodeVersion + "（" + s.NodePath + "）"
                        : s.NodeVersion + " 太舊，kn 需要 Node.js " + s.MinNodeMajor + " 以上。"));

            AddRow("Git", s.GitVersion != null,
                s.GitVersion ?? "找不到 Git。kn 會讀取專案的分支與提交，請先安裝 Git。");

            string knText;
            bool knOk = s.KnUpToDate;
            if (!s.KnInstalled) knText = s.ServerHasKn ? "尚未安裝，按「安裝 kn」。" : "尚未安裝；伺服器也還沒有建置 kn（npm run build:cli）。";
            else if (!s.ServerHasKn) knText = "已安裝：" + s.KnPath + "（伺服器沒有提供 kn，無法比對版本）";
            else if (!s.KnUpToDate) knText = "已安裝，但和伺服器上的版本不同，按「更新 kn」。";
            else knText = "已安裝且是最新版：" + s.KnPath;
            AddRow("kn 指令", knOk, knText);

            string pathText = s.PathConfigured
                ? "已在使用者 PATH（新開的終端機可直接輸入 kn）"
                : "還不在使用者 PATH，安裝時會自動加入。";
            if (s.ShadowingKn != null) pathText += Environment.NewLine + "注意：PATH 上另有 " + s.ShadowingKn + "，終端機會優先用它。";
            AddRow("PATH", s.PathConfigured && s.ShadowingKn == null, pathText);

            string loginText;
            if (s.LoginUrl == null) loginText = "尚未登入，請在下方貼上 CLI Token。";
            else if (!s.LoginMatchesServer) loginText = "目前登入的是 " + s.LoginUrl + "，不是這台伺服器。";
            else if (s.LoginError != null) loginText = s.LoginError;
            else loginText = "已登入，成員：" + s.LoginMember;
            AddRow("kn 登入", s.LoggedIn, loginText);

            if (s.RemoteClientOutdated)
            {
                AddRow("遠端工作檯", false, "伺服器上有新版本的遠端工作檯，可從工具列下載。");
            }

            _rows.ResumeLayout();
            _installButton.Text = s.KnInstalled ? "更新 kn" : "安裝 kn";
            _installButton.Enabled = s.ServerHasKn;
            _nodeButton.Visible = !s.NodeOk;
        }

        private void AddRow(string name, bool ok, string text)
        {
            int row = _rows.RowCount++;
            _rows.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            Label key = RemoteUi.CreateLabel((ok ? "✓ " : "⚠ ") + name, ok ? RemoteUi.Ok : RemoteUi.Warn, 9.5f, FontStyle.Bold);
            key.Margin = new Padding(0, 4, 8, 4);
            Label value = RemoteUi.CreateLabel(text, RemoteUi.Text, 9.5f, FontStyle.Regular);
            value.MaximumSize = new Size(570, 0);
            value.Margin = new Padding(0, 4, 0, 4);
            _rows.Controls.Add(key, 0, row);
            _rows.Controls.Add(value, 1, row);
        }

        /// <summary>Installs or updates kn. When <paramref name="quiet"/> is set, failures only go to the log.</summary>
        public async Task<bool> InstallAsync(bool quiet)
        {
            if (_busy) return false;
            SetBusy(true);
            bool ok = false;
            try
            {
                await KnCliManager.InstallAsync(_origin, _status != null ? _status.ServerSha256 : null, Log);
                Log("kn 安裝完成。");
                ok = true;
            }
            catch (Exception ex)
            {
                Log("安裝失敗：" + ex.Message);
                if (!quiet) MessageBox.Show(this, "安裝 kn 失敗：" + ex.Message, "kn 指令", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            finally
            {
                SetBusy(false);
            }
            await RefreshAsync();
            return ok;
        }

        private async Task LoginAsync()
        {
            string token = _tokenBox.Text.Trim();
            if (token.Length == 0)
            {
                Log("請先貼上 CLI Token。");
                return;
            }
            if (_busy) return;
            SetBusy(true);
            try
            {
                Log("正在用 kn 登入 " + _origin + " …");
                KnCliManager.ProcessResult result = await KnCliManager.LoginAsync(_origin, token);
                string text = result.Combined();
                if (text.Length > 0) Log(text);
                if (result.ExitCode == 0)
                {
                    _tokenBox.Text = "";
                }
                else
                {
                    Log("登入失敗（退出碼 " + result.ExitCode + "）。請確認 Token 正確且尚未撤銷。");
                }
            }
            finally
            {
                SetBusy(false);
            }
            await RefreshAsync();
        }

        private void OpenTerminal()
        {
            try
            {
                KnCliManager.OpenTerminal(_origin);
            }
            catch (Exception ex)
            {
                Log("無法開啟終端機：" + ex.Message);
            }
        }

        private void OpenUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                Log("無法開啟瀏覽器：" + ex.Message);
            }
        }
    }
}
