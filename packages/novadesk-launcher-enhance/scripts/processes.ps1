param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new()
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

public static class LauncherProcesses {
    [StructLayout(LayoutKind.Sequential)]
    struct UnicodeString { public ushort Length, MaximumLength; public IntPtr Buffer; }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public uint Next, Threads;
        public long WorkingSetPrivate;
        public uint HardFaults, ThreadsHigh;
        public ulong Cycles;
        public long Created, UserTime, KernelTime;
        public UnicodeString Image;
        public int Priority;
        public IntPtr Id, Parent;
    }
    public sealed class Row {
        public int ProcessId, ParentProcessId;
        public string Name, ExecutablePath, CommandLine, Started;
    }
    [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int kind, IntPtr data, int size, out int needed);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, IntPtr data, int size, out int needed);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder text, ref int size);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
    static string CommandLine(IntPtr handle) {
        int needed;
        NtQueryInformationProcess(handle, 60, IntPtr.Zero, 0, out needed);
        if (needed <= 0 || needed > 1024 * 1024) return null;
        IntPtr data = Marshal.AllocHGlobal(needed);
        try {
            int ignored;
            if (NtQueryInformationProcess(handle, 60, data, needed, out ignored) < 0) return null;
            UnicodeString text = (UnicodeString)Marshal.PtrToStructure(data, typeof(UnicodeString));
            long offset = text.Buffer.ToInt64() - data.ToInt64();
            if (offset < 0 || offset + text.Length > needed || text.Length % 2 != 0) return null;
            return Marshal.PtrToStringUni(text.Buffer, text.Length / 2);
        } finally { Marshal.FreeHGlobal(data); }
    }
    public static Row[] Snapshot() {
        int size = 1024 * 1024;
        IntPtr data = IntPtr.Zero;
        try {
            int status;
            while (true) {
                data = Marshal.AllocHGlobal(size);
                int needed;
                status = NtQuerySystemInformation(5, data, size, out needed);
                if (status != unchecked((int)0xC0000004)) break;
                Marshal.FreeHGlobal(data); data = IntPtr.Zero;
                size = Math.Max(size * 2, needed + 65536);
                if (size > 64 * 1024 * 1024) throw new InvalidOperationException("Process snapshot exceeds limit.");
            }
            if (status < 0) throw new Win32Exception(status, "Native process snapshot failed.");
            var rows = new List<Row>();
            int offset = 0, prefix = Marshal.SizeOf(typeof(ProcessInfo));
            var path = new StringBuilder(32768);
            while (offset <= size - prefix) {
                IntPtr item = IntPtr.Add(data, offset);
                ProcessInfo info = (ProcessInfo)Marshal.PtrToStructure(item, typeof(ProcessInfo));
                int pid = unchecked((int)info.Id.ToInt64());
                var row = new Row { ProcessId = pid, ParentProcessId = unchecked((int)info.Parent.ToInt64()),
                    Name = info.Image.Buffer == IntPtr.Zero ? "" : Marshal.PtrToStringUni(info.Image.Buffer, info.Image.Length / 2),
                    Started = info.Created > 0 ? DateTime.FromFileTimeUtc(info.Created).ToString("o", CultureInfo.InvariantCulture) : null };
                IntPtr handle = OpenProcess(0x1000, false, pid);
                if (handle != IntPtr.Zero) {
                    try {
                        long created, exited, kernel, user;
                        // A PID may have been recycled since the system snapshot. Never mix its identities.
                        if (GetProcessTimes(handle, out created, out exited, out kernel, out user) && created == info.Created) {
                            path.Length = 0; int length = path.Capacity;
                            if (QueryFullProcessImageName(handle, 0, path, ref length)) row.ExecutablePath = path.ToString();
                            row.CommandLine = CommandLine(handle);
                        }
                    } finally { CloseHandle(handle); }
                }
                rows.Add(row);
                if (info.Next == 0) break;
                if (info.Next < prefix || info.Next > size - offset) throw new InvalidOperationException("Invalid process snapshot.");
                offset += (int)info.Next;
            }
            return rows.ToArray();
        } finally { if (data != IntPtr.Zero) Marshal.FreeHGlobal(data); }
    }
}

'@
Add-Type -AssemblyName System.Web.Extensions
$serializer = [System.Web.Script.Serialization.JavaScriptSerializer]::new()
$serializer.MaxJsonLength = 16777216
while ($null -ne ($request = [Console]::ReadLine())) {
  if ($request -ne 'snapshot') { continue }
  try { [Console]::WriteLine($serializer.Serialize([LauncherProcesses]::Snapshot())) }
  catch { @{error=$_.Exception.Message} | ConvertTo-Json -Compress }
}
