using System.Drawing;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    /// <summary>Dusk Slate colors and control factories shared by the remote workbench windows.</summary>
    internal static class RemoteUi
    {
        public static readonly Color Canvas = Color.FromArgb(27, 32, 41);
        public static readonly Color Panel = Color.FromArgb(36, 43, 56);
        public static readonly Color Well = Color.FromArgb(23, 28, 36);
        public static readonly Color Border = Color.FromArgb(72, 86, 112);
        public static readonly Color Text = Color.FromArgb(231, 237, 246);
        public static readonly Color Muted = Color.FromArgb(141, 153, 174);
        public static readonly Color Accent = Color.FromArgb(122, 162, 247);
        public static readonly Color Ok = Color.FromArgb(76, 201, 155);
        public static readonly Color Warn = Color.FromArgb(234, 179, 84);
        public static readonly Color Error = Color.FromArgb(239, 120, 136);

        public static Font UiFont(float size, FontStyle style)
        {
            return new Font("Microsoft JhengHei UI", size, style);
        }

        public static Button CreateButton(string text, bool primary)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.AutoSize = true;
            btn.MinimumSize = new Size(96, 32);
            btn.Padding = new Padding(10, 0, 10, 0);
            btn.Margin = new Padding(0, 0, 8, 0);
            btn.FlatStyle = FlatStyle.Flat;
            btn.Cursor = Cursors.Hand;
            btn.Font = UiFont(9.5f, FontStyle.Regular);
            if (primary)
            {
                btn.BackColor = Accent;
                btn.ForeColor = Color.FromArgb(17, 24, 39);
                btn.FlatAppearance.BorderColor = Accent;
            }
            else
            {
                btn.BackColor = Color.FromArgb(45, 54, 70);
                btn.ForeColor = Text;
                btn.FlatAppearance.BorderColor = Border;
            }
            return btn;
        }

        public static Label CreateLabel(string text, Color color, float size, FontStyle style)
        {
            Label label = new Label();
            label.Text = text;
            label.ForeColor = color;
            label.Font = UiFont(size, style);
            label.AutoSize = true;
            return label;
        }

        public static TextBox CreateInput()
        {
            TextBox box = new TextBox();
            box.BorderStyle = BorderStyle.FixedSingle;
            box.BackColor = Well;
            box.ForeColor = Text;
            box.Font = new Font("Consolas", 10.5f, FontStyle.Regular);
            return box;
        }
    }

    /// <summary>Flat dark renderer so the toolbar matches the web workbench.</summary>
    internal sealed class DarkToolStripRenderer : ToolStripProfessionalRenderer
    {
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
        {
            using (SolidBrush brush = new SolidBrush(RemoteUi.Panel)) e.Graphics.FillRectangle(brush, e.AffectedBounds);
        }

        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            using (Pen pen = new Pen(RemoteUi.Border))
            {
                e.Graphics.DrawLine(pen, 0, e.AffectedBounds.Bottom - 1, e.AffectedBounds.Right, e.AffectedBounds.Bottom - 1);
            }
        }

        protected override void OnRenderButtonBackground(ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Selected && !e.Item.Pressed) return;
            using (SolidBrush brush = new SolidBrush(Color.FromArgb(52, 63, 82)))
            {
                e.Graphics.FillRectangle(brush, new Rectangle(Point.Empty, e.Item.Size));
            }
        }

        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            int x = e.Item.Width / 2;
            using (Pen pen = new Pen(RemoteUi.Border)) e.Graphics.DrawLine(pen, x, 4, x, e.Item.Height - 4);
        }
    }
}
