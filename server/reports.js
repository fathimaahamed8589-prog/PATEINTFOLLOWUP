'use strict';
// Report builders (return a plain table) + renderers for Excel, PDF and CSV.
// Heavy libraries are loaded only when an export is requested (keeps server start-up fast and crash-proof).
const { all, today, getSettings } = require('./db');
const { dailyRegister, listFollowups, getPatient } = require('./service');
const { procedureAnalysis } = require('./analytics');

const inr = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const col = (key, label, extra = {}) => ({ key, label, ...extra });

async function buildReport(type, q) {
  const t = today();
  const from = q.from || t, to = q.to || from;
  switch (type) {
    case 'daily-register': {
      const date = q.date || q.from || t;
      const { summary, visits } = await dailyRegister(date);
      let rows = visits.slice().reverse();
      if (q.procedure) rows = rows.filter(v => v.procedure === q.procedure);
      return {
        title: `Daily Patient Register — ${date}`,
        subtitle: `Patients ${summary.total_patients} · New ${summary.new_patients} · Follow-up ${summary.followup_patients} · Procedures ${summary.procedures} · Consultation only ${summary.consultation_only} · Revenue ${inr(summary.revenue)}`,
        columns: [col('n', '#', { width: 5 }), col('pid', 'Patient ID', { width: 11 }), col('patient_name', 'Name', { width: 22 }), col('age', 'Age', { width: 6 }),
          col('mobile', 'Mobile', { width: 14 }), col('kind', 'New/Existing', { width: 12 }), col('visit_type', 'Type', { width: 13 }), col('procedure', 'Procedure', { width: 24 }),
          col('session_no', 'Session', { width: 8 }), col('amount', 'Amount', { width: 11, money: true }), col('payment_mode', 'Mode', { width: 8 }),
          col('next_visit_date', 'Next visit', { width: 12 }), col('remarks', 'Remarks', { width: 30 })],
        rows: rows.map((v, i) => ({ ...v, n: i + 1, kind: v.is_new ? 'New' : 'Existing' })),
        totals: { amount: rows.reduce((s, r) => s + r.amount, 0) },
      };
    }
    case 'revenue': {
      const params = [from, to]; let pf = '';
      if (q.procedure) { pf = 'AND procedure = ?'; params.push(q.procedure); }
      const rows = await all(`SELECT visit_date AS date, COUNT(DISTINCT patient_id) AS patients,
          SUM(CASE WHEN visit_type='procedure' THEN 1 ELSE 0 END) AS procedures,
          SUM(CASE WHEN payment_mode='Cash' THEN amount ELSE 0 END) AS cash, SUM(CASE WHEN payment_mode='UPI' THEN amount ELSE 0 END) AS upi,
          SUM(CASE WHEN payment_mode='Card' THEN amount ELSE 0 END) AS card, SUM(amount) AS total
          FROM visits WHERE visit_date >= ? AND visit_date <= ? ${pf} GROUP BY visit_date ORDER BY visit_date`, ...params);
      const sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
      return {
        title: `Revenue Report — ${from} to ${to}`, subtitle: `${q.procedure ? 'Procedure: ' + q.procedure + ' · ' : ''}Total collection ${inr(sum('total'))}`,
        columns: [col('date', 'Date', { width: 12 }), col('patients', 'Patients', { width: 9 }), col('procedures', 'Procedures', { width: 11 }),
          col('cash', 'Cash', { width: 12, money: true }), col('upi', 'UPI', { width: 12, money: true }), col('card', 'Card', { width: 12, money: true }), col('total', 'Total', { width: 13, money: true })],
        rows, totals: { patients: sum('patients'), procedures: sum('procedures'), cash: sum('cash'), upi: sum('upi'), card: sum('card'), total: sum('total') },
      };
    }
    case 'procedures': {
      const rows = await procedureAnalysis(from, to, q.procedure);
      const sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
      return {
        title: `Procedure-wise Report — ${from} to ${to}`, subtitle: `Total procedure revenue ${inr(sum('revenue'))}`,
        columns: [col('name', 'Procedure', { width: 28 }), col('sessions', 'Sessions', { width: 10 }), col('patients', 'Patients', { width: 10 }),
          col('revenue', 'Revenue', { width: 13, money: true }), col('avg_per_session', 'Avg / session', { width: 13, money: true }),
          col('repeat_sessions', 'Repeat sessions', { width: 14 }), col('repeat_session_pct', 'Repeat %', { width: 10 }), col('repeat_patient_pct', 'Patients returning %', { width: 18 })],
        rows, totals: { sessions: sum('sessions'), revenue: sum('revenue') },
      };
    }
    case 'procedure-log': {
      const params = [from, to]; let pf = '';
      if (q.procedure) { pf = 'AND v.procedure = ?'; params.push(q.procedure); }
      const rows = await all(`SELECT v.visit_date, p.pid, p.name AS patient_name, v.procedure, v.session_no, v.amount, v.payment_mode, v.next_visit_date, v.remarks,
          t.planned_sessions, t.completed_sessions, t.status
          FROM visits v JOIN patients p ON p.id = v.patient_id LEFT JOIN treatments t ON t.id = v.treatment_id
          WHERE v.visit_type = 'procedure' AND v.visit_date >= ? AND v.visit_date <= ? ${pf} ORDER BY v.visit_date, v.id`, ...params);
      return {
        title: `Procedure Log — ${from} to ${to}`, subtitle: `${rows.length} procedures · ${inr(rows.reduce((s, r) => s + r.amount, 0))}`,
        columns: [col('visit_date', 'Date', { width: 12 }), col('pid', 'Patient ID', { width: 11 }), col('patient_name', 'Patient', { width: 22 }), col('procedure', 'Procedure', { width: 24 }),
          col('session_no', 'Session', { width: 8 }), col('planned_sessions', 'Planned', { width: 8 }), col('completed_sessions', 'Done', { width: 7 }),
          col('amount', 'Amount', { width: 11, money: true }), col('next_visit_date', 'Next session', { width: 12 }), col('status', 'Status', { width: 12 })],
        rows, totals: { amount: rows.reduce((s, r) => s + r.amount, 0) },
      };
    }
    case 'followups-pending': {
      const rows = await listFollowups({ view: 'open', procedure: q.procedure, from: q.from, to: q.to, limit: 2000 });
      return {
        title: 'Pending Follow-up List', subtitle: `${rows.length} open follow-ups · as of ${t}${q.from || q.to ? ` · visits scheduled ${q.from || '…'} to ${q.to || '…'}` : ''}`,
        columns: [col('bucket', 'Status', { width: 10 }), col('patient_name', 'Patient', { width: 22 }), col('age', 'Age', { width: 6 }), col('mobile', 'Mobile', { width: 14 }),
          col('procedure', 'Procedure', { width: 24 }), col('session_no', 'Session', { width: 8 }), col('procedure_date', 'Procedure date', { width: 13 }),
          col('scheduled_date', 'Next visit', { width: 12 }), col('status', 'Contact status', { width: 30 }), col('reason_text', 'Reason', { width: 24 }), col('expected_return', 'Expected return', { width: 14 }), col('remarks', 'Remarks', { width: 28 })],
        rows: rows.map(r => ({ ...r, bucket: r.bucket === 'overdue' ? 'OVERDUE' : r.bucket === 'today' ? 'TODAY' : 'Upcoming', reason_text: r.reason === 'Other' ? r.reason_text : r.reason })), totals: null,
      };
    }
    case 'patient-history': {
      const id = parseInt(q.patient_id, 10);
      const h = await getPatient(id);
      const p = h.patient;
      return {
        title: `Treatment History — ${p.name} (${p.pid})`,
        subtitle: `Age ${p.age ?? '—'} · ${p.gender || '—'} · ${p.mobile} · First visit ${p.first_visit_date} · Total paid ${inr(h.totals.paid)} · Outstanding ${inr(h.totals.outstanding)}`,
        columns: [col('visit_date', 'Date', { width: 12 }), col('visit_type', 'Type', { width: 13 }), col('procedure', 'Procedure', { width: 26 }), col('session_no', 'Session', { width: 8 }),
          col('amount', 'Amount', { width: 11, money: true }), col('payment_mode', 'Mode', { width: 8 }), col('next_visit_date', 'Next visit', { width: 12 }), col('remarks', 'Remarks', { width: 36 })],
        rows: h.visits.slice().reverse(), totals: { amount: h.totals.paid },
        extra: {
          'Treatment courses': h.treatments.map(x => `${x.procedure}: ${x.completed_sessions}/${x.planned_sessions} sessions, ${x.status}, paid ${inr(x.paid)}${x.package_amount ? `, balance ${inr(x.balance)}` : ''}`),
          'Follow-up contacts': h.contacts.map(c => `${c.on_date || c.at.slice(0, 10)} · ${c.procedure || ''} · ${c.status}${c.reason ? ' · ' + c.reason : ''}${c.remarks ? ' · ' + c.remarks : ''}`),
        },
      };
    }
    default: return null;
  }
}

const cell = (c, v) => (v == null ? '' : c.money ? inr(v) : String(v));

async function toXlsx(rep) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = (await getSettings()).clinic_name;
  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.addRow([rep.title]).font = { bold: true, size: 14 };
  ws.addRow([rep.subtitle]).font = { italic: true, color: { argb: 'FF555555' } };
  const head = ws.addRow(rep.columns.map(c => c.label));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }; });
  rep.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width || 14; });
  for (const r of rep.rows) {
    const row = ws.addRow(rep.columns.map(c => r[c.key] ?? ''));
    rep.columns.forEach((c, i) => { if (c.money) row.getCell(i + 1).numFmt = '"₹"#,##0'; });
  }
  if (rep.totals) {
    const tr = ws.addRow(rep.columns.map((c, i) => (i === 0 ? 'TOTAL' : rep.totals[c.key] ?? '')));
    tr.font = { bold: true };
    rep.columns.forEach((c, i) => { if (c.money) tr.getCell(i + 1).numFmt = '"₹"#,##0'; });
  }
  if (rep.extra) for (const [k, list] of Object.entries(rep.extra)) {
    ws.addRow([]); ws.addRow([k]).font = { bold: true };
    for (const line of list) ws.addRow([line]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function toCsv(rep) {
  const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [rep.columns.map(c => esc(c.label)).join(',')];
  for (const r of rep.rows) lines.push(rep.columns.map(c => esc(r[c.key])).join(','));
  return '﻿' + lines.join('\n');
}

async function toPdf(rep) {
  const PDFDocument = require('pdfkit');
  const clinic = (await getSettings()).clinic_name;
  return new Promise((resolve, reject) => {
    const landscape = rep.columns.length > 7;
    const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 32 });
    const bufs = []; doc.on('data', b => bufs.push(b)); doc.on('end', () => resolve(Buffer.concat(bufs))); doc.on('error', reject);
    const W = doc.page.width - 64;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f766e').text(clinic.toUpperCase());
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(rep.title);
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(rep.subtitle.replace(/₹/g, 'Rs. '), { width: W });
    doc.moveDown(0.6);
    const totalW = rep.columns.reduce((s, c) => s + (c.width || 12), 0);
    const widths = rep.columns.map(c => ((c.width || 12) / totalW) * W);
    const fs = rep.columns.length > 10 ? 6.5 : 8;
    const drawRow = (vals, bold, shade) => {
      const heights = vals.map((v, i) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).heightOfString(String(v), { width: widths[i] - 6 }));
      const h = Math.max(...heights) + 6;
      if (doc.y + h > doc.page.height - 40) { doc.addPage(); drawHeader(); }
      const y = doc.y; let x = 32;
      if (shade) doc.rect(32, y, W, h).fill(shade);
      doc.fillColor(shade === '#0f766e' ? '#fff' : '#111').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs);
      vals.forEach((v, i) => { doc.text(String(v), x + 3, y + 3, { width: widths[i] - 6 }); x += widths[i]; });
      doc.y = y + h;
      doc.moveTo(32, doc.y).lineTo(32 + W, doc.y).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
    };
    const drawHeader = () => drawRow(rep.columns.map(c => c.label), true, '#0f766e');
    drawHeader();
    rep.rows.forEach((r, i) => drawRow(rep.columns.map(c => cell(c, r[c.key]).replace(/₹/g, 'Rs. ')), false, i % 2 ? '#f8fafc' : null));
    if (rep.totals) drawRow(rep.columns.map((c, i) => (i === 0 ? 'TOTAL' : rep.totals[c.key] != null ? cell(c, rep.totals[c.key]).replace(/₹/g, 'Rs. ') : '')), true, '#ecfeff');
    if (rep.extra) for (const [k, list] of Object.entries(rep.extra)) {
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10).fillColor('#111').text(k);
      doc.font('Helvetica').fontSize(8.5).fillColor('#333');
      list.forEach(l => doc.text('• ' + l.replace(/₹/g, 'Rs. '), { width: W }));
    }
    doc.moveDown(1).font('Helvetica-Oblique').fontSize(7).fillColor('#888')
      .text(`Generated ${new Date().toLocaleString('en-IN', { timeZone: process.env.CLINIC_TZ || 'Asia/Kolkata' })} · CONFIDENTIAL patient information — handle per clinic privacy policy.`);
    doc.end();
  });
}

module.exports = { buildReport, toXlsx, toPdf, toCsv };
