# Book

Notebooks with real pages: write line by line on ruled paper, draw by hand, and place shapes copied from Excalidraw. Idea by **Obada Alzidi**, built by Abdulrahman Souda. One app of [Dev Tools](../../../README.md), at http://127.0.0.1:5190/book/.

## The shelf

- **New book**: a name, the side it **opens from**, and a cover colour. Each book starts with one page.
  - **Left** (like English): page 1 on the left, pages turn to the left, `→` goes forward.
  - **Right** (like Arabic): page 1 on the right, pages run right to left, `←` goes forward; the page is mirrored (margin on the right) and an empty line starts on the right.
  - Change it later with the pencil on the cover, or by clicking the book's name in the top bar.
- Click a cover to open the book; hover it to **edit** (name, side, colour) or **delete** it (with all its pages). A book that opens from the right has its spine on the right.
- A cover shows how many pages the book has, how many are written, and when you last wrote in it.

### Folders

They work like the folders of [Excalidraw](../../excalidraw/v1/README.md) and [Workflows](../../workflows/v1/README.md), and a folder can also hold folders (*Study / DB*).

- **New folder** (`f`) makes one in the open folder and lets you type its name right away. **New book** (`n`) goes in the open folder.
- **Folders / All books** switches between the folders and every book in one list (each with its folder's name). Sort by last written, created, name or pages; search (`/`) looks in every folder under the open one. The view and the order are remembered.
- **Drag** a book or a folder onto a folder to move it, or onto a name in the path to take it out. **Move to a folder** (on the card, or in the right-click menu) does the same. Both have an **Undo**.
- **Right-click** a book, a folder or an empty spot for everything else. Shift + right-click keeps the browser's own menu.
- Deleting a folder keeps what it holds: its books and folders move up one level.
- `?folder=<id>` links straight to a folder; the browser's Back goes back through folders and from a book to its shelf.

## Pages

- An open book shows two pages side by side (one on a narrow screen). Turn with the arrows, `←` `→` or `PageUp` `PageDown`.
- **+ Page** adds a page after the current one; turning past the last page adds one when the last page has something on it. **Delete page** removes the current one (a book keeps at least one).
- **Right-click a page**: *Add a page on the left / right* (left and right on the paper, so it follows the side the book opens from), *Draw a shape…*, *Insert from the library…*, *Empty this page*, *Delete this page*. On the empty sheet next to an odd last page: *Add a page here*. Shift + right-click (or right-click on selected text) keeps the browser's own menu.
- Each page shows **when you first wrote or drew on it**, and **when you last edited it** (when that is more than a minute later). The server sets both, so they are true for every device.
- `?book=<id>&page=<n>` links straight to a page.

## Tools

| Tool | Key | What |
|---|---|---|
| Write | `W` | Type on the 22 ruled lines (handwriting font, Arabic and English, right-to-left on its own). When the page is full, `Enter` goes on to the next page; `Backspace` at the start goes back. |
| Draw | `D` | Draw with the mouse, a pen or a finger. Six inks, three widths. |
| Erase | `E` | Removes every drawn line you touch. |
| Shapes | `S` | Opens the **shapes toolbar** (also **+ Shape**), like Excalidraw's: **Select** `V`, **Rectangle** `R`, **Diamond** `D`, **Ellipse** `O`, **Arrow** `A`, **Line** `L`, a stroke colour, a fill (none / hachure / solid) and your **Library**. Pick a tool and drag on the page (a click gives a default size); the shape is drawn by Excalidraw, hand-drawn like there, and the tool goes back to Select. With Select: drag to move, drag the corner to resize, `✕` or `Delete` to remove. **Several at once**: `Shift` / `Ctrl` + click adds a shape to the selection, a box dragged on an empty spot selects every shape it touches (with `Shift` / `Ctrl` it adds them), `Ctrl A` selects the page; they move, duplicate, delete and go to front / back together. **With shapes selected, the colour and fill in the toolbar change them** (their Excalidraw elements are restyled and drawn again; the toolbar shows the selection's colour and fill). |

- **Shapes from Excalidraw**: select shapes in the Excalidraw app, `Ctrl C`, then `Ctrl V` on a page (any tool). **Library** in the shapes toolbar shows your Excalidraw library to pick from.
- **Right-click a shape**: *Delete*, *Duplicate*, *Bring to front*, *Send to back* for the shape, or for all the selected shapes when it is one of them (above the page items). The shapes are drawn with the Excalidraw library (loaded from unpkg the first time) and kept as an SVG image plus their Excalidraw elements.
- `Ctrl Z` undoes the last drawing, erasing or shape change on the page (writing has the browser's own undo).
- Everything saves by itself shortly after a change; the top bar shows *Saving…* / *Saved*.

## Data

`apps/book/data/app.db` (git-ignored), see `migrations/0001_init.sql`:

| Table | What |
|---|---|
| `books` | name, cover colour, direction (`ltr` opens from the left, `rtl` from the right), its folder (`group_id`), created / updated, shelf order |
| `book_groups` | the folders: name, the folder it is in (`parent`), created |
| `pages` | book, page number, the written text, the hand drawing (JSON strokes in page units 600 x 840), created, **written** (first content), **updated** |
| `shapes` | page, position and size on the page, the Excalidraw elements (JSON) and their SVG |

## API

| Route | What |
|---|---|
| `GET books` | the shelf: books (`folder`: its folder id) and folders |
| `POST book-create {name, color, direction, folder?}` / `book-update {id, name?, color?, direction?, folder?}` / `book-delete {id}` | books |
| `POST move {ids, folder}` | puts books in a folder (`""` = no folder) |
| `POST folder-create {name, parent?}` / `folder-rename {id, name}` / `folder-move {id, parent}` / `folder-delete {id}` | folders |
| `GET book?id` | one book with all its pages |
| `POST page-add {book, after?, before?}` / `page-delete {id}` | pages |
| `POST page-save {id, text, strokes, shapes}` | the whole content of a page; sets `written` the first time and `updated` on every change |
