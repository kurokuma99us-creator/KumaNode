using System;
using System.Drawing;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    /// <summary>
    /// Entry point of KumaNodeRemote.exe: the Windows remote workbench for members whose KumaNode server runs on
    /// another machine. Single instance per user; a second launch just brings the window forward.
    /// </summary>
    internal static class RemoteProgram
    {
        private const string MutexName = "Local\\KumaNode.Remote";
        private const string ShowEventName = "Local\\KumaNode.Remote.Show";

        [STAThread]
        private static void Main()
        {
            EmbeddedAssets.InstallAssemblyResolver();

            bool createdNew;
            using (Mutex singleInstance = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    SignalExistingInstance();
                    return;
                }
                LauncherLog.Open(RemotePaths.LogsDir());
                EmbeddedAssets.PreloadWebView2NativeLoader(RemotePaths.NativeDir());
                RunGui();
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RunGui()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (EventWaitHandle showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName))
            using (Icon icon = TrayIconFactory.CreateStatusIcon(TrayVisualState.Running))
            using (RemoteMainWindow window = new RemoteMainWindow(RemoteStateStore.Load(), icon))
            {
                Thread listener = new Thread(delegate()
                {
                    while (true)
                    {
                        try
                        {
                            showEvent.WaitOne();
                            if (window.IsDisposed) return;
                            window.ShowAndFocus();
                        }
                        catch (Exception ex)
                        {
                            LauncherLog.Debug("RemoteProgram.listener", ex);
                            return;
                        }
                    }
                });
                listener.IsBackground = true;
                listener.Start();
                Application.Run(window);
            }
        }

        private static void SignalExistingInstance()
        {
            try
            {
                EventWaitHandle showEvent;
                if (EventWaitHandle.TryOpenExisting(ShowEventName, out showEvent))
                {
                    using (showEvent) showEvent.Set();
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteProgram.SignalExistingInstance", ex);
            }
        }
    }
}
