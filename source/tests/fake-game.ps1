# A stand-in for the PoE window (same class and title), used by tests/hotkeys.mjs.
# On Ctrl+C or Ctrl+Alt+C it copies the text in item.txt, or does nothing if that file is empty, like hovering nothing in game.
# It logs Ctrl+F, Ctrl+V (with the clipboard's text) and Enter in search.log, like typing in a stash search.
# It logs every copy, and puts your clipboard (text, image or files) back when it closes.
param([Parameter(Mandatory)][string]$Dir)
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Windows.Forms;
public static class FakeGame {
  delegate IntPtr Proc(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct WndClass { public uint style; public Proc proc; public int a, b; public IntPtr inst, icon, cursor, brush; public string menu, name; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassW(ref WndClass c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string title, uint style, int x, int y, int w, int h, IntPtr p, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern short GetKeyState(int k);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string n);
  static Proc keep; static string dir;

  static IntPtr OnMessage(IntPtr h, uint m, IntPtr w, IntPtr l) {
    if ((m == 0x100 || m == 0x104) && (int)w == 0x43 && GetKeyState(0x11) < 0) {
      File.AppendAllText(Path.Combine(dir, "copies.log"), GetKeyState(0x12) < 0 ? "copy with Alt\n" : "copy\n");
      string item = File.ReadAllText(Path.Combine(dir, "item.txt"));
      if (item.Length > 0) Clipboard.SetText(item);
      return IntPtr.Zero;
    }
    if (m == 0x100 && GetKeyState(0x11) < 0 && ((int)w == 0x46 || (int)w == 0x56)) {
      File.AppendAllText(Path.Combine(dir, "search.log"), (int)w == 0x46 ? "find\n" : "paste " + (Clipboard.ContainsText() ? Clipboard.GetText() : "") + "\n");
      return IntPtr.Zero;
    }
    if (m == 0x100 && (int)w == 0x0D) {
      File.AppendAllText(Path.Combine(dir, "search.log"), "enter\n");
      return IntPtr.Zero;
    }
    return DefWindowProcW(h, m, w, l);
  }

  public static void Run(string folder) {
    dir = folder;
    string text = Clipboard.ContainsText() ? Clipboard.GetText() : null;
    var image = Clipboard.ContainsImage() ? Clipboard.GetImage() : null;
    var files = Clipboard.ContainsFileDropList() ? Clipboard.GetFileDropList() : null;
    try {
      string old = Path.Combine(dir, "old-clipboard.txt");
      if (File.Exists(old)) Clipboard.SetText(File.ReadAllText(old));
      keep = OnMessage;
      var c = new WndClass { proc = keep, inst = GetModuleHandleW(null), name = "POEWindowClass" };
      RegisterClassW(ref c);
      IntPtr hwnd = CreateWindowExW(0, "POEWindowClass", "Path of Exile", 0x10CF0000, 200, 150, 900, 600, IntPtr.Zero, IntPtr.Zero, c.inst, IntPtr.Zero);
      File.WriteAllText(Path.Combine(dir, "ready.txt"), hwnd.ToInt64().ToString());
      DateTime end = DateTime.Now.AddSeconds(90);
      while (!File.Exists(Path.Combine(dir, "quit.txt")) && DateTime.Now < end) {
        Application.DoEvents();
        System.Threading.Thread.Sleep(5);
      }
      DestroyWindow(hwnd);
    } finally {
      if (text == null && image == null && files == null) Clipboard.Clear();
      else {
        var data = new DataObject();
        if (text != null) data.SetText(text);
        if (image != null) data.SetImage(image);
        if (files != null) data.SetFileDropList(files);
        Clipboard.SetDataObject(data, true, 10, 50);
      }
    }
  }
}
"@
[FakeGame]::Run($Dir)
