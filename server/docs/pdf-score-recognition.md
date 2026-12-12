# PDF score recognition

The `/api/compositions/recognize-score` endpoint runs optical music recognition (OMR) on an uploaded PDF. It is intentionally separate from `/analyze-pdf`, which only extracts text and metadata.

## Runtime requirement

- Install a supported Java runtime and Audiveris on the API host.
- Ensure the Audiveris CLI executable is on `PATH`, or set `AUDIVERIS_BIN` to its absolute path.
- Optional: set `AUDIVERIS_TIMEOUT_MS` (default 120000).
- Restart the API after installing/configuring the OMR engine.

The service invokes Audiveris with argument arrays (not a shell), writes each upload to a private temporary directory, enforces a 20 MB PDF limit and a 120-second default timeout, caps MusicXML output at 15 MB, and removes temporary files after each request.

## API

`POST /api/compositions/recognize-score`

Authentication: Supabase bearer token. Content type: `multipart/form-data`, field name `file`.

Successful responses return `status: "review_required"`, a MusicXML document, and a summary of recognized parts, measures, notes, meter and tempo. The result is not automatically published or stored.

If Audiveris is unavailable the endpoint returns `503` with `AUDIVERIS_NOT_INSTALLED`. The client must show this as a setup issue, not as a failed/empty score.

## Validation workflow for Nakubaliana

1. Upload the original 14-page `Nakubaliana` SATB PDF.
2. Confirm the recognition summary reports four distinct parts: Soprano, Alto, Tenor and Bass. Do not infer SATB from the filename alone.
3. Check the opening 4/4 meter and tempo marking of 80 against the printed score.
4. Compare note pitches, rests, ties, lyrics and measure boundaries against the PDF. OMR output requires human review; do not generate a learner-facing preview until uncertain passages are corrected.
5. Only after review, pass the approved MusicXML to the later audio/MIDI rendering stage. A 30-second preview should be sliced at musical boundaries and preserve all four voices in sync.

## Tests

Run `npm test` from `server/` to execute the MusicXML summary tests. End-to-end recognition still requires Audiveris installed on the test host and the actual reference PDF.
