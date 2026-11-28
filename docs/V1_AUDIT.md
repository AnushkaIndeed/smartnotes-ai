# V1 audit

## Upload

- Route: `POST /api/files/upload` (`server/routes/files.js`), 10 MB, memory storage
- Extraction: `pdf-parse`, whole file at once
- Stored in: `File` model (`filename`, `extractedText`, `userId`)

## Chat

- Route: `POST /api/ai/chat` (`server/routes/ai.js`)
- Context: whole text, cut at 30,000 chars
- Returns: `{ answer, truncated }`
- UI history is not persisted; switching to another note or PDF clears the active chat.

## Regression checklist (run before every merge)

- [x] Register, log in, log out
- [x] Create, edit, delete a note
- [x] Move a note between folders — N/A: the app has no folder feature; notes are standalone.
- [x] Upload and delete a PDF
- [x] Chat about a note
- [x] Chat about a PDF
- [x] A second account can't see the first account's data
