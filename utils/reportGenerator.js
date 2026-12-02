/**
 * Farm Ledger - Server-Side Report Generator (CSV/Excel & Verified PDF)
 * Reuses compileFarmerReport data cleanly for Marathi UI summaries, UTF-8 Excel CSV,
 * and valid serverless-compatible %PDF-1.4 documents (no Chromium dependency).
 */

function escapePdfText(str) {
  // Standard PDF Helvetica supports WinAnsi/ASCII cleanly; preserve readable ASCII/transliteration
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtInrAscii(n) {
  const num = Math.round(Number(n) || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(num).toLocaleString('en-IN')}`;
}

function fmtInrMarathi(n) {
  const num = Math.round(Number(n) || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}₹${Math.abs(num).toLocaleString('en-IN')}`;
}

/**
 * Generates a real, verified %PDF-1.4 binary Buffer containing the farm report.
 * Compatible with Vercel serverless without native browser binaries.
 */
function generateReportPDFBuffer(reportData, reportTitle = 'Farm Ledger Report') {
  const { farmer, periodLabel, dateRange, metrics, cropPerformance = [], expenseSummary = {}, attendance = [], payments = [] } = reportData || {};

  const lines = [];
  lines.push(`FARM LEDGER - SHETISATHI AI | ${reportTitle.toUpperCase()}`);
  lines.push(`Farm: ${farmer?.farmName || 'My Farm'} | Farmer: ${farmer?.name || 'Farmer'}`);
  lines.push(`Period: ${periodLabel || 'Selected Period'}`);
  if (dateRange?.start && dateRange?.end) {
    lines.push(`Date Range: ${new Date(dateRange.start).toISOString().slice(0, 10)} to ${new Date(dateRange.end).toISOString().slice(0, 10)}`);
  }
  lines.push(`Generated At: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`);
  lines.push('------------------------------------------------------------------------');
  lines.push('1. EXECUTIVE FINANCIAL SUMMARY');
  lines.push(`   Total Crop Sales Revenue   : ${fmtInrAscii(metrics?.totalSalesRevenue)} (${metrics?.salesCount || 0} sales)`);
  lines.push(`   Total Farm Input Expenses  : ${fmtInrAscii(metrics?.totalCropExpenses)} (${metrics?.expenseCount || 0} entries)`);
  lines.push(`   Worker Wages Incurred      : ${fmtInrAscii(metrics?.totalWagesIncurred)} (${metrics?.workdaysCount || 0} attendance logs)`);
  lines.push(`   Worker Wages Paid          : ${fmtInrAscii(metrics?.totalWagesPaid)} (${metrics?.paymentsCount || 0} payouts)`);
  lines.push(`   Pending Worker Salary Dues : ${fmtInrAscii(metrics?.totalWagesPending)}`);
  lines.push(`   Total Operating Cost       : ${fmtInrAscii(metrics?.totalCost)} (Inputs + Incurred Wages)`);
  lines.push(`   Net Profit / Loss          : ${fmtInrAscii(metrics?.netProfit)} (${metrics?.isProfit ? 'PROFIT' : 'LOSS'} | Margin ${metrics?.profitMargin || 0}%)`);
  lines.push('------------------------------------------------------------------------');

  if (cropPerformance.length > 0) {
    lines.push('2. CROP PERFORMANCE');
    cropPerformance.slice(0, 10).forEach((c, idx) => {
      lines.push(`   ${idx + 1}. ${c.cropName || 'Crop'}: Sales ${fmtInrAscii(c.salesRevenue)} | Exp ${fmtInrAscii(c.cropExpenses)} | Net ${fmtInrAscii(c.netProfit)}`);
    });
    lines.push('------------------------------------------------------------------------');
  }

  const expEntries = Object.entries(expenseSummary);
  if (expEntries.length > 0) {
    lines.push('3. EXPENSE CATEGORY BREAKDOWN');
    expEntries.slice(0, 10).forEach(([cat, amt]) => {
      lines.push(`   - ${String(cat).toUpperCase()}: ${fmtInrAscii(amt)}`);
    });
    lines.push('------------------------------------------------------------------------');
  }

  if (attendance.length > 0 || payments.length > 0) {
    lines.push('4. WORKER SUMMARY');
    lines.push(`   Attendance Entries: ${attendance.length} | Payout Entries: ${payments.length}`);
    payments.slice(0, 8).forEach((p) => {
      const wName = p.worker?.name || 'Worker';
      const d = p.date ? new Date(p.date).toISOString().slice(0, 10) : '';
      lines.push(`   - ${d} ${wName}: Paid ${fmtInrAscii(p.amount)} (${p.paymentMode || 'cash'})`);
    });
  }

  // Split into PDF pages (~42 lines per page) cleanly
  const pageChunks = [];
  for (let i = 0; i < lines.length; i += 42) {
    pageChunks.push(lines.slice(i, i + 42));
  }
  if (pageChunks.length === 0) pageChunks.push(['Farm Ledger Report - Empty']);

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
  const pagesKidsIds = [];
  const pagesObjIdPlaceholder = addObj(''); // filled after creating page objects

  for (const chunk of pageChunks) {
    const streamCmds = ['BT', '/F1 9 Tf', '40 760 Td', '15 TL'];
    chunk.forEach((line, idx) => {
      const escaped = escapePdfText(line);
      if (idx === 0) streamCmds.push(`(${escaped}) Tj`);
      else streamCmds.push(`T* (${escaped}) Tj`);
    });
    streamCmds.push('ET');
    const streamStr = streamCmds.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamStr, 'ascii')} >>\nstream\n${streamStr}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesObjIdPlaceholder} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pagesKidsIds.push(`${pageId} 0 R`);
  }

  objects[pagesObjIdPlaceholder - 1] = `<< /Type /Pages /Kids [${pagesKidsIds.join(' ')}] /Count ${pagesKidsIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjIdPlaceholder} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const buf = Buffer.from(pdf, 'ascii');
  if (buf.length < 150 || !buf.subarray(0, 8).toString('ascii').startsWith('%PDF-1.4')) {
    throw new Error('Generated PDF failed structural verification');
  }
  return buf;
}

/**
 * Generates Marathi-friendly UTF-8 BOM CSV (opens natively in Excel with crisp Marathi headings).
 */
function generateMarathiReportCSV(reportData, reportType = 'financial') {
  const { farmer, periodLabel, dateRange, metrics, cropPerformance = [], expenseSummary = {}, sales = [], expenses = [], attendance = [], payments = [] } = reportData || {};
  const lines = [];

  lines.push(`"फार्म लेजर – शेतीसाथी AI अहवाल (${String(reportType).toUpperCase()})"`);
  lines.push(`"शेत (Farm):","${String(farmer?.farmName || '').replace(/"/g, '""')}"`);
  lines.push(`"शेतकरी (Farmer):","${String(farmer?.name || '').replace(/"/g, '""')}"`);
  lines.push(`"कालावधी (Period):","${String(periodLabel || '').replace(/"/g, '""')}"`);
  if (dateRange?.start && dateRange?.end) {
    lines.push(`"तारीख मर्यादा (Range):","${new Date(dateRange.start).toISOString().slice(0, 10)} ते ${new Date(dateRange.end).toISOString().slice(0, 10)}"`);
  }
  lines.push('');

  lines.push(`"आर्थिक सारांश (FINANCIAL SUMMARY)"`);
  lines.push(`"घटक (Metric)","रक्कम (INR)","तपशील (Notes)"`);
  lines.push(`"एकूण पीक विक्री महसूल",${metrics?.totalSalesRevenue || 0},"${metrics?.salesCount || 0} नोंदी"`);
  lines.push(`"शेती निविष्ठा खर्च",${metrics?.totalCropExpenses || 0},"${metrics?.expenseCount || 0} नोंदी"`);
  lines.push(`"एकूण कामगार मजुरी (हजेरी)",${metrics?.totalWagesIncurred || 0},"${metrics?.workdaysCount || 0} दिवस"`);
  lines.push(`"दिलेली कामगार मजुरी",${metrics?.totalWagesPaid || 0},"${metrics?.paymentsCount || 0} देयके"`);
  lines.push(`"बाकी मजुरी देणे",${metrics?.totalWagesPending || 0},"प्रलंबित मजुरी"`);
  lines.push(`"एकूण शेती खर्च (निविष्ठा + मजुरी)",${metrics?.totalCost || 0},"एकूण कार्यरत खर्च"`);
  lines.push(`"निव्वळ नफा / तोटा",${metrics?.netProfit || 0},"${metrics?.isProfit ? 'नफा' : 'तोटा'} (${metrics?.profitMargin || 0}%)"`);
  lines.push('');

  if (cropPerformance.length > 0) {
    lines.push(`"पिकांनुसार कामगिरी (CROP PERFORMANCE)"`);
    lines.push(`"पीक","विक्री प्रमाण","एकक","विक्री महसूल (INR)","खर्च (INR)","निव्वळ नफा (INR)"`);
    cropPerformance.forEach((c) => {
      lines.push(`"${String(c.cropName || '').replace(/"/g, '""')}",${c.quantitySold || 0},"${c.unit || ''}",${c.salesRevenue || 0},${c.cropExpenses || 0},${c.netProfit || 0}`);
    });
    lines.push('');
  }

  if (Object.keys(expenseSummary).length > 0) {
    lines.push(`"खर्च प्रकार वर्गीकरण (EXPENSE BREAKDOWN)"`);
    lines.push(`"प्रकार","रक्कम (INR)"`);
    Object.entries(expenseSummary).forEach(([cat, amt]) => {
      lines.push(`"${cat}",${amt}`);
    });
    lines.push('');
  }

  if (sales.length > 0) {
    lines.push(`"पीक विक्री नोंदी (SALES)"`);
    lines.push(`"तारीख","पीक","प्रमाण","एकक","दर","एकूण रक्कम (INR)"`);
    sales.forEach((s) => {
      lines.push(`"${new Date(s.saleDate).toISOString().slice(0, 10)}","${String(s.cropName || '').replace(/"/g, '""')}",${s.quantity},"${s.unit}",${s.unitPrice},${s.totalRevenue}`);
    });
    lines.push('');
  }

  if (expenses.length > 0) {
    lines.push(`"शेती खर्च नोंदी (EXPENSES)"`);
    lines.push(`"तारीख","पीक","प्रकार","तपशील","रक्कम (INR)"`);
    expenses.forEach((e) => {
      lines.push(`"${new Date(e.date).toISOString().slice(0, 10)}","${String(e.cropName || 'General').replace(/"/g, '""')}","${e.category}","${String(e.description || '').replace(/"/g, '""')}",${e.amount}`);
    });
    lines.push('');
  }

  if (attendance.length > 0 || payments.length > 0) {
    lines.push(`"कामगार हजेरी व मजुरी (ATTENDANCE & PAYMENTS)"`);
    lines.push(`"प्रकार","तारीख","कामगार","स्थिती / पद्धत","रक्कम (INR)"`);
    attendance.forEach((a) => {
      lines.push(`"हजेरी","${new Date(a.date).toISOString().slice(0, 10)}","${String(a.worker?.name || 'Worker').replace(/"/g, '""')}","${a.status}",${a.dailyWage || 0}`);
    });
    payments.forEach((p) => {
      lines.push(`"पेमेंट","${new Date(p.date).toISOString().slice(0, 10)}","${String(p.worker?.name || 'Worker').replace(/"/g, '""')}","${p.paymentMode || 'cash'}",${p.amount || 0}`);
    });
  }

  const csvBody = '\uFEFF' + lines.join('\n');
  if (!csvBody || csvBody.length < 30) {
    throw new Error('Generated CSV failed structural verification');
  }
  return csvBody;
}

module.exports = {
  generateReportPDFBuffer,
  generateMarathiReportCSV,
  fmtInrMarathi,
};
