import test from "node:test";
import assert from "node:assert/strict";
import { summarizeMusicXml } from "../services/scoreRecognition.js";

test("summarizes a four-part SATB MusicXML score", () => {
  const xml = `<?xml version="1.0"?>
  <score-partwise version="4.0">
    <work><work-title>Nakubaliana</work-title></work>
    <part-list>
      <score-part id="P1"><part-name>Soprano</part-name></score-part>
      <score-part id="P2"><part-name>Alto</part-name></score-part>
      <score-part id="P3"><part-name>Tenor</part-name></score-part>
      <score-part id="P4"><part-name>Bass</part-name></score-part>
    </part-list>
    <part id="P1"><measure number="1"><attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes><direction><sound tempo="80"/></direction><note><pitch/></note></measure></part>
    <part id="P2"><measure number="1"><note><pitch/></note></measure></part>
    <part id="P3"><measure number="1"><note><pitch/></note></measure></part>
    <part id="P4"><measure number="1"><note><pitch/></note></measure></part>
  </score-partwise>`;
  const summary = summarizeMusicXml(xml);
  assert.equal(summary.title, "Nakubaliana");
  assert.equal(summary.partCount, 4);
  assert.equal(summary.measureCount, 1);
  assert.equal(summary.noteCount, 4);
  assert.equal(summary.timeSignature, "4/4");
  assert.equal(summary.tempoBpm, 80);
  assert.deepEqual(summary.parts.map((part) => part.name), ["Soprano", "Alto", "Tenor", "Bass"]);
});

test("returns safe null metadata when score omits title, meter and tempo", () => {
  const summary = summarizeMusicXml("<score-partwise><part-list/><part id=\"P1\"><measure number=\"1\"><note/></measure></part></score-partwise>");
  assert.equal(summary.title, null);
  assert.equal(summary.timeSignature, null);
  assert.equal(summary.tempoBpm, null);
  assert.equal(summary.partCount, 1);
  assert.equal(summary.noteCount, 1);
});
