// What the gate holds in memory at once: one inbound mail, read whole before it is stamped and written. A Worker has 128 MB.
export const GATE_BYTES_MAX = 10 * 1024 * 1024;
/** The most a mail's header block may hold: it is read as text and split into headers before the sender is checked. */
export const HEADER_BYTES_MAX = 256 * 1024;
