// A page of a list. A list shrinks while a page of it is open (the last send of a page is answered, a mailbox is removed), so a
// page past the end answers the last one, and says which page it is.

/**
 * The rows of page `asked`, or of the last page when `asked` is past it. `total` counts the rows of every page; `read` reads
 * `size` rows from an offset.
 */
export async function paged<Row>(asked: number, size: number, total: Promise<number>, read: (offset: number) => Promise<Row[]>): Promise<{ rows: Row[]; page: number }> {
	const [all, rows] = await Promise.all([total, read((asked - 1) * size)]);
	const page = Math.min(asked, Math.max(1, Math.ceil(all / size)));
	return { rows: page === asked ? rows : await read((page - 1) * size), page };
}
