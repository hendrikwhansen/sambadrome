const TEXTS: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/**
 * What a browser sends when the form with this address is submitted exactly as the page shows it:
 * the value of every input, also the hidden ones, but not a checkbox or radio button that is not
 * checked, and nothing from a disabled one.
 */
export function formFields(body: string, action: string): Record<string, string> {
  const form = body.split(/(?=<form\b)/).find((part) => part.includes(` action="${action}"`));
  if (form === undefined) throw new Error(`no form with the address ${action}`);
  const fields: Record<string, string> = {};
  for (const [input] of form.slice(0, form.indexOf("</form>")).matchAll(/<input\b[^>]*>/g)) {
    const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(input)?.[1];
    const choice = ["checkbox", "radio"].includes(attribute("type") ?? "");
    // Without the values, which may have these words in them.
    const flags = input.replace(/="[^"]*"/g, "");
    if (/\sdisabled\b/.test(flags) || (choice && !/\schecked\b/.test(flags))) continue;
    const value = attribute("value") ?? "on";
    fields[attribute("name") ?? ""] = value.replace(
      /&(amp|lt|gt|quot|#39);/g,
      (t) => TEXTS[t] ?? t,
    );
  }
  return fields;
}
