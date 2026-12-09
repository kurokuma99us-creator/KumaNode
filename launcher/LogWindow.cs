using System;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    internal sealed class LogWindow : Form
    {
        private readonly ProcessSupervisor _supervisor;
        private readonly TextBox _logBox;

        public LogWindow(ProcessSupervisor supervisor, Icon appIcon)
        {
            _supervisor = supervisor;
            Text = "KumaNode — 執行日誌";
            Icon = appIcon;
            Size = new Size(860, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(27, 32, 41);

            Panel topBar = new Panel();
            topBar.Dock = DockStyle.Top;
            topBar.Height = 44;
            topBar.Padding = new Padding(10, 6, 10, 6);
            topBar.BackColor = Color.FromArgb(36, 43, 56);

            Button openDirBtn = MakeBtn("開啟日誌資料夾");
            openDirBtn.Location = new Point(10, 7);
            openDirBtn.Click += delegate
            {
                try { Process.Start(new ProcessStartInfo(_supervisor.LogsDirectory) { UseShellExecute = true }); }
                catch (Exception ex) { LauncherLog.Debug("LogWindow.OpenDir", ex); }
            };

            Button clearBtn = MakeBtn("清空顯示");
            clearBtn.Location = new Point(146, 7);
            clearBtn.Click += delegate
            {
                _supervisor.ClearMemoryLogs();
                _logBox.Clear();
            };

            topBar.Controls.Add(openDirBtn);
            topBar.Controls.Add(clearBtn);

            _logBox = new TextBox();
            _logBox.Dock = DockStyle.Fill;
            _logBox.Multiline = true;
            _logBox.ReadOnly = true;
            _logBox.ScrollBars = ScrollBars.Both;
            _logBox.WordWrap = false;
            _logBox.BorderStyle = BorderStyle.None;
            _logBox.BackColor = Color.FromArgb(23, 28, 36);
            _logBox.ForeColor = Color.FromArgb(231, 237, 246);
            _logBox.Font = new Font("Consolas", 9.25f, FontStyle.Regular);

            Controls.Add(_logBox);
            Controls.Add(topBar);

            string[] snapshot = _supervisor.GetLogSnapshot();
            if (snapshot.Length > 0)
            {
                _logBox.Text = string.Join(Environment.NewLine, snapshot) + Environment.NewLine;
                _logBox.SelectionStart = _logBox.TextLength;
                _logBox.ScrollToCaret();
            }

            _supervisor.LogReceived += OnLine;
        }

        private static Button MakeBtn(string text)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.Size = new Size(126, 30);
            btn.FlatStyle = FlatStyle.Flat;
            btn.BackColor = Color.FromArgb(45, 54, 70);
            btn.ForeColor = Color.FromArgb(231, 237, 246);
            btn.FlatAppearance.BorderColor = Color.FromArgb(72, 86, 112);
            return btn;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetTitleBarDarkMode(Handle, true);
        }

        private void OnLine(string line)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(delegate
                {
                    if (!IsDisposed) _logBox.AppendText(line + Environment.NewLine);
                }));
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LogWindow.OnLine", ex);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) _supervisor.LogReceived -= OnLine;
            base.Dispose(disposing);
        }
    }
}
