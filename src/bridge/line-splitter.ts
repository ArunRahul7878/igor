/**
 * Splits a stream of text chunks into lines on `\n` (a trailing `\r` is
 * dropped). A line longer than `maxChars` without a newline is discarded up to
 * the next newline, so garbage cannot grow the buffer without bound.
 */
export class LineSplitter {
  private buf = "";
  private skipping = false;
  constructor(private readonly maxChars = 32_768) {}

  push(chunk: string): string[] {
    const lines: string[] = [];
    let rest = chunk;
    for (;;) {
      const nl = rest.indexOf("\n");
      if (nl < 0) {
        if (!this.skipping) {
          this.buf += rest;
          if (this.buf.length > this.maxChars) {
            this.buf = "";
            this.skipping = true;
          }
        }
        return lines;
      }
      const head = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      if (this.skipping) {
        this.skipping = false;
        this.buf = "";
        continue;
      }
      let line = this.buf + head;
      this.buf = "";
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > this.maxChars) continue;
      lines.push(line);
    }
  }
}
