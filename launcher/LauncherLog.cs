using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace KumaNodeLauncher
{
    internal static class LauncherLog
    {
        private const int MaxMemoryLines = 1500;
        private static readonly object SyncLock = new object();
        private static readonly List<string> Lines = new List<string>();
        private static string _logsDirectory;

        public static event Action<string> LineAppended;

        public static void Open(string logsDirectory)
        {
            lock (SyncLock)
            {
                _logsDirectory = logsDirectory;
                try
                {
                    Directory.CreateDirectory(logsDirectory);
                    PruneOldLogs(logsDirectory, 7);
                }
                catch
                {
                    // Logging initialization must never crash the launcher
                }
            }
        }

        public static void Append(string source, string message)
        {
            if (string.IsNullOrEmpty(message)) return;
            string line = string.Format("[{0:HH:mm:ss}] [{1}] {2}", DateTime.Now, source, message);
            lock (SyncLock)
            {
                Lines.Add(line);
                if (Lines.Count > MaxMemoryLines)
                {
                    Lines.RemoveRange(0, Lines.Count - MaxMemoryLines);
                }
                if (!string.IsNullOrEmpty(_logsDirectory))
                {
                    try
                    {
                        string file = Path.Combine(_logsDirectory, string.Format("launcher-{0:yyyy-MM-dd}.log", DateTime.Now));
                        File.AppendAllText(file, line + Environment.NewLine, new UTF8Encoding(false));
                    }
                    catch
                    {
                        // Ignore log file write error
                    }
                }
            }
            Action<string> handler = LineAppended;
            if (handler != null) handler(line);
        }

        public static void Debug(string scope, Exception ex)
        {
            if (ex == null) return;
            Append("DEBUG", scope + ": " + ex.Message);
        }

        public static void Warn(string scope, Exception ex)
        {
            if (ex == null) return;
            Append("WARN", scope + ": " + ex.Message);
        }

        public static string[] Snapshot()
        {
            lock (SyncLock)
            {
                return Lines.ToArray();
            }
        }

        public static void ClearMemory()
        {
            lock (SyncLock)
            {
                Lines.Clear();
            }
        }

        private static void PruneOldLogs(string dir, int keepDays)
        {
            DateTime cutoff = DateTime.Now.AddDays(-keepDays);
            foreach (string file in Directory.GetFiles(dir, "launcher-*.log"))
            {
                try
                {
                    if (File.GetLastWriteTime(file) < cutoff) File.Delete(file);
                }
                catch
                {
                    // Ignore locked or already-removed log file
                }
            }
        }
    }
}
