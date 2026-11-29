import type { PageEditOperation } from "@/contracts/studio";

export type PageEditPreviews = Record<string, readonly string[]>;
export const editRanges = (op: Pick<PageEditOperation, "from" | "to" | "ranges">) => op.ranges?.length ? op.ranges : [op];

/** Incremental, bounded decoder for commit arguments only. It never executes
 * partial JSON. Headers become usable only after their closing quote; escaped
 * characters and surrogate pairs may span any number of provider chunks. */
export class PageEditPreviewDecoder {
  private mode = "start";
  private key = "";
  private value = "";
  private role = "key";
  private escaped = false;
  private unicode: string | undefined;
  private keys = new Set<string>();
  private fields = new Map<string, string>();
  private replacements: string[] = [];
  private array = false;
  private size = 0;
  private invalid = false;

  append(delta: string) {
    this.size += delta.length;
    if (this.size > 256 * 1024) this.invalid = true;
    for (const c of delta) {
      if (this.invalid) break;
      if (this.mode === "string") {
        if (this.unicode !== undefined) {
          if (!/[\da-f]/i.test(c)) { this.invalid = true; continue; }
          this.unicode += c;
          if (this.unicode.length === 4) { this.value += String.fromCharCode(parseInt(this.unicode, 16)); this.unicode = undefined; }
        } else if (this.escaped) {
          this.escaped = false;
          if (c === "u") this.unicode = "";
          else {
            const escapes: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
            if (!(c in escapes)) this.invalid = true;
            else this.value += escapes[c];
          }
        } else if (c === "\\") this.escaped = true;
        else if (c === '"') {
          if (this.role === "key") {
            this.key = this.value;
            if (this.keys.has(this.key)) this.invalid = true;
            this.keys.add(this.key); this.mode = "colon";
          } else {
            if (this.array) this.replacements.push(this.value);
            else this.fields.set(this.key, this.value);
            this.mode = this.array ? "arrayComma" : "comma";
          }
          this.value = "";
        } else if (c.charCodeAt(0) < 32) this.invalid = true;
        else this.value += c;
        continue;
      }
      if (/\s/.test(c)) continue;
      switch (this.mode) {
        case "start": this.expect(c, "{", "keyOrEnd"); break;
        case "keyOrEnd": if (c === "}") { this.mode = "done"; break; } // falls through
        case "key": this.string(c, "key"); break;
        case "colon": this.expect(c, ":", "value"); break;
        case "value":
          if (c === "[" && this.key === "replacements") { this.array = true; this.mode = "arrayValueOrEnd"; }
          else this.string(c, "value");
          break;
        case "arrayValueOrEnd": if (c === "]") { this.array = false; this.mode = "comma"; break; } // falls through
        case "arrayValue": if (this.replacements.length >= 8) this.invalid = true; else this.string(c, "value"); break;
        case "arrayComma": if (c === "]") { this.array = false; this.mode = "comma"; } else this.expect(c, ",", "arrayValue"); break;
        case "comma": if (c === "}") this.mode = "done"; else this.expect(c, ",", "key"); break;
        default: this.invalid = true;
      }
    }
  }
  private expect(c: string, expected: string, next: string) { if (c !== expected) this.invalid = true; else this.mode = next; }
  private string(c: string, role: string) { if (c !== '"') this.invalid = true; else { this.role = role; this.value = ""; this.mode = "string"; } }

  preview(itemID: string, operationID: string): readonly string[] | undefined {
    if (this.invalid || this.fields.get("item_id") !== itemID || this.fields.get("action") !== "commit"
      || this.fields.get("operation_id") !== operationID || !this.fields.get("lease_token")) return;
    if (this.keys.has("replacement") && this.keys.has("replacements")) return;
    const partial = this.mode === "string" && this.role === "value" ? this.value.replace(/[\uD800-\uDBFF]$/, "") : undefined;
    if (this.keys.has("replacements")) return [...this.replacements, ...(this.array && partial !== undefined ? [partial] : [])];
    const text = this.fields.get("replacement") ?? (this.key === "replacement" ? partial : undefined);
    return text === undefined ? undefined : [text];
  }
}
