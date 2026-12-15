# Read-only Windows process and TCP inspection shared by status and startup.
# CIM/WMI process and TCP providers can take tens of seconds on a healthy desktop.
# Inspect the same executable/owner identities directly through Windows read-only APIs.
if (-not ('NovaDeskDreamSkin.ConnectionNative' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Net;
using System.Runtime.InteropServices;
namespace NovaDeskDreamSkin {
  public sealed class Listener {
    public string LocalAddress;
    public int OwningProcess;
  }
  public static class ConnectionNative {
    [DllImport("iphlpapi.dll", SetLastError=true)]
    static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool sort, int family, int kind, uint reserved);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, IntPtr data, int size, out int needed);
    public static string CommandLine(int pid) {
      IntPtr process = OpenProcess(0x1000, false, pid);
      if (process == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
      IntPtr data = IntPtr.Zero;
      try {
        int needed;
        NtQueryInformationProcess(process, 60, IntPtr.Zero, 0, out needed);
        if (needed <= 0 || needed > 1048576) throw new InvalidOperationException("Invalid watcher command-line size.");
        data = Marshal.AllocHGlobal(needed);
        int status = NtQueryInformationProcess(process, 60, data, needed, out needed);
        if (status != 0) throw new InvalidOperationException("Cannot inspect watcher command line.");
        int length = (ushort)Marshal.ReadInt16(data);
        IntPtr text = Marshal.ReadIntPtr(data, IntPtr.Size == 8 ? 8 : 4);
        return Marshal.PtrToStringUni(text, length / 2);
      } finally { if (data != IntPtr.Zero) Marshal.FreeHGlobal(data); CloseHandle(process); }
    }
    public static Listener[] Listeners(int port) {
      var result = new List<Listener>();
      foreach (int family in new int[] { 2, 23 }) {
        int size = 0;
        uint status = GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 3, 0);
        if (status != 122 && status != 0) throw new Win32Exception((int)status);
        IntPtr table = Marshal.AllocHGlobal(size);
        try {
          status = GetExtendedTcpTable(table, ref size, false, family, 3, 0);
          if (status != 0) throw new Win32Exception((int)status);
          int count = Marshal.ReadInt32(table);
          int stride = family == 2 ? 24 : 56;
          for (int i = 0; i < count; i++) {
            IntPtr row = IntPtr.Add(table, 4 + i * stride);
            int portOffset = family == 2 ? 8 : 20;
            int rowPort = Marshal.ReadByte(row, portOffset) * 256 + Marshal.ReadByte(row, portOffset + 1);
            if (rowPort != port) continue;
            byte[] address = new byte[family == 2 ? 4 : 16];
            Marshal.Copy(IntPtr.Add(row, family == 2 ? 4 : 0), address, 0, address.Length);
            result.Add(new Listener { LocalAddress = new IPAddress(address).ToString(),
              OwningProcess = Marshal.ReadInt32(row, family == 2 ? 20 : 52) });
          }
        } finally { Marshal.FreeHGlobal(table); }
      }
      return result.ToArray();
    }
  }
}
'@
}
