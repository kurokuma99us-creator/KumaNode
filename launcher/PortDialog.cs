using System;
using System.Drawing;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    internal sealed class PortDialog : Form
    {
        private readonly NumericUpDown _portInput;
        public int SelectedPort { get; private set; }

        public PortDialog(int currentPort, Icon appIcon)
        {
            SelectedPort = currentPort;
            Text = "修改 KumaNode 連接埠";
            Icon = appIcon;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size(340, 148);
            BackColor = Color.FromArgb(36, 43, 56);
            ForeColor = Color.FromArgb(231, 237, 246);

            Label label = new Label();
            label.Text = "請輸入新的本機連接埠（1024 - 65535，預設 4886）：";
            label.AutoSize = true;
            label.Location = new Point(18, 20);

            _portInput = new NumericUpDown();
            _portInput.Minimum = 1024;
            _portInput.Maximum = 65535;
            _portInput.Value = Math.Max(1024, Math.Min(65535, currentPort));
            _portInput.Location = new Point(18, 48);
            _portInput.Width = 300;
            _portInput.BackColor = Color.FromArgb(23, 28, 36);
            _portInput.ForeColor = Color.FromArgb(231, 237, 246);

            Button okBtn = new Button();
            okBtn.Text = "套用並重啟";
            okBtn.DialogResult = DialogResult.OK;
            okBtn.Size = new Size(106, 30);
            okBtn.Location = new Point(114, 96);
            okBtn.FlatStyle = FlatStyle.Flat;
            okBtn.BackColor = Color.FromArgb(122, 162, 247);
            okBtn.ForeColor = Color.FromArgb(17, 24, 39);
            okBtn.FlatAppearance.BorderColor = Color.FromArgb(122, 162, 247);
            okBtn.Click += delegate { SelectedPort = (int)_portInput.Value; };

            Button cancelBtn = new Button();
            cancelBtn.Text = "取消";
            cancelBtn.DialogResult = DialogResult.Cancel;
            cancelBtn.Size = new Size(88, 30);
            cancelBtn.Location = new Point(230, 96);
            cancelBtn.FlatStyle = FlatStyle.Flat;
            cancelBtn.BackColor = Color.FromArgb(45, 54, 70);
            cancelBtn.ForeColor = Color.FromArgb(231, 237, 246);
            cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(72, 86, 112);

            Controls.Add(label);
            Controls.Add(_portInput);
            Controls.Add(okBtn);
            Controls.Add(cancelBtn);
            AcceptButton = okBtn;
            CancelButton = cancelBtn;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetTitleBarDarkMode(Handle, true);
        }
    }
}
