/** A line-oriented link to a board. Lines carry no trailing newline. */
export interface Transport {
  /** Send one line. The transport adds the newline. Rejects if the link is broken. */
  send(line: string): Promise<void>;
  /** Called for every line received. Returns an unsubscribe function. */
  onLine(handler: (line: string) => void): () => void;
  /** Called once when the link drops (cable pulled, port error). Not called for a local `close()`. */
  onClose(handler: (reason?: Error) => void): () => void;
  close(): Promise<void>;
}
