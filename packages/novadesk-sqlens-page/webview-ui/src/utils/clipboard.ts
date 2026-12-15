/**
 * 把文本写入系统剪贴板。
 *
 * novadesk 页面在 Windows 上可能被 Permissions Policy 禁止使用异步剪贴板，
 * 因此失败时回退到隐藏文本域配合 execCommand，确保用户主动点击复制仍可用。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.info('[clipboard] async clipboard unavailable, fallback to execCommand', error);
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    textarea.setAttribute('readonly', '');
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    textarea.remove();
    if (!ok) {
      console.info('[clipboard] execCommand copy returned false');
    }
    return ok;
  } catch (error) {
    console.info('[clipboard] execCommand copy failed', error);
    return false;
  }
}
