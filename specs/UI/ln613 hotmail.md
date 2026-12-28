# ln613 hotmail

Browse the Hotmail emails exported to MongoDB (the `email_archive.emails` collection), with email bodies and attachments stored on Cloudinary.

## Layout

- header
  - back button
  - title "ln613 hotmail"
  - search box
- email list
  - data from MongoDB (`email_archive.emails`), sorted by date desc
  - infinite scroll (loaded in pages)
  - each row: sender, subject (with a 📎 when it has attachments), body preview, date
  - searchable (subject, sender name/address, body preview)

## Interactions

- on search input: filter the list (debounced), reset to the top
- on scroll near the bottom: load the next page
- on email click: open a detail popup dialog
  - show subject, from, to, cc, date
  - attachments: links to their Cloudinary URLs
  - body: fetched from Cloudinary (`bodyUrl`) and rendered in a sandboxed iframe
  - close on the X button or by clicking outside the dialog
