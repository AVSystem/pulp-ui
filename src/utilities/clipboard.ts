// Writes the text to the clipboard and answers whether it was written. A page
// that is not served securely has no clipboard, and a browser may refuse the
// write without permission: neither is an error of the caller, so both answer
// false instead of throwing.
export async function copyText(text: string | undefined): Promise<boolean> {
  if (text === undefined || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
