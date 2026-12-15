(() => {
  'use strict';

  const width = 595, height = 842;
  const margin = 36, contentWidth = width - 2 * margin;
  const bottom = height - margin - 18;
  const scale = 2;
  const green = '#174a32', ink = '#172c23';
  const encoder = new TextEncoder();

  // Each page is an image rendered by the browser so Hindi and other scripts keep their shaping.
  function imagePdf(images) {
    const parts = [];
    const offsets = [0];
    let length = 0;
    function append(item) {
      const bytes = typeof item === 'string' ? encoder.encode(item) : item;
      length += bytes.byteLength;
      parts.push(bytes);
    }
    function object(id, text, stream) {
      offsets[id] = length;
      append(id + ' 0 obj\n' + text);
      if (stream) {
        append('\nstream\n');
        append(stream);
        append('\nendstream');
      }
      append('\nendobj\n');
    }
    append('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Count ' + images.length + ' /Kids [' +
      images.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
    for (const [index, image] of images.entries()) {
      const id = 3 + index * 3;
      const content = encoder.encode('q ' + width + ' 0 0 ' + height + ' 0 0 cm /Sheet Do Q');
      object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + width + ' ' + height +
        '] /Resources << /XObject << /Sheet ' + (id + 1) + ' 0 R >> >> /Contents ' + (id + 2) + ' 0 R >>');
      object(id + 1, '<< /Type /XObject /Subtype /Image /Width ' + width * scale + ' /Height ' + height * scale +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.byteLength + ' >>', image);
      object(id + 2, '<< /Length ' + content.byteLength + ' >>', content);
    }
    const xref = length;
    append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
    for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
    append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, {type:'application/pdf'});
  }

  async function build({patientName, patientCode, date, followUp, followUpNotes, labels = [], rows = [], logo,
    title = 'Prescription', sections = [], comparison}) {
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext('2d');
    if (!context) throw Error('PDF drawing is unavailable.');
    context.scale(scale, scale);
    context.textBaseline = 'top';
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
    const images = [];
    const prescriptionColumns = labels.includes('Quantity') ? [132,62,68,36,225] : [151,66,39,267];
    let y;
    function font(size, bold = false) {
      context.font = (bold ? '700 ' : '400 ') + size + 'px system-ui, "Noto Sans Devanagari", sans-serif';
    }
    function text(value, x, top, size, bold = false, color = ink) {
      context.fillStyle = color;
      font(size,bold);
      context.fillText(value, x, top);
    }
    function wrap(value, limit) {
      const lines = [];
      for (const paragraph of String(value || '').split(/\r?\n/u)) {
        let line = '';
        for (const word of paragraph.trim().split(/\s+/u)) {
          const combined = line ? line + ' ' + word : word;
          if (context.measureText(combined).width <= limit) { line = combined; continue; }
          if (line) lines.push(line);
          line = '';
          const letters = segmenter ? Array.from(segmenter.segment(word), item => item.segment) : Array.from(word);
          for (const letter of letters) {
            if (line && context.measureText(line + letter).width > limit) { lines.push(line); line = ''; }
            line += letter;
          }
        }
        lines.push(line);
      }
      return lines;
    }
    function start() {
      context.fillStyle = '#fff';
      context.fillRect(0,0,width,height);
      if (logo?.naturalWidth) {
        const logoWidth = 92;
        const logoHeight = Math.min(45, logoWidth * logo.naturalHeight / logo.naturalWidth);
        const fitted = Math.min(logoWidth, logoHeight * logo.naturalWidth / logo.naturalHeight);
        context.drawImage(logo,(width-fitted)/2,30,fitted,logoHeight);
      }
      for (const [label, top, size, color] of [
        ['Prajapati Homeopathic Clinic',81,21,green],
        ['Dr. Umesh Prajapati',111,12,ink]
      ]) {
        font(size,true);
        text(label, (width - context.measureText(label).width) / 2, top, size, true, color);
      }
      text(title,margin,145,17,true,green);
      y = 176;
      if (patientName) {
        font(11,true);
        for (const line of wrap('Pt. Name: ' + patientName,contentWidth)) {
          text(line,margin,y,11,true);
          y += 16;
        }
      }
      if (patientCode) text('Registration No.: ' + patientCode,margin,y,11,true);
      if (date) {
        const label = 'Visit Date: ' + date;
        font(11,true);
        text(label,width-margin-context.measureText(label).width,y,11,true);
      }
      if (patientCode || date) y += 16;
      y += 10;
    }
    function rowLines(row, columns, header) {
      font(header ? 10 : 11,header);
      return row.map((value,i) => wrap(value,columns[i] - 14));
    }
    const heightOf = cells => Math.max(...cells.map(lines => lines.length)) * 16 + 12;
    function drawRow(cells, columns, header = false) {
      const rowHeight = heightOf(cells);
      if (header) {
        context.fillStyle = green;
        context.fillRect(margin,y,contentWidth,rowHeight);
      }
      context.strokeStyle = '#c5d5cc';
      let x = margin;
      cells.forEach((lines,i) => {
        if (!header) context.strokeRect(x,y,columns[i],rowHeight);
        lines.forEach((line,j) => text(line,x+7,y+6+j*16,header ? 10 : 11,header,header ? '#fff' : ink));
        x += columns[i];
      });
      y += rowHeight;
    }
    async function finish() {
      text(String(images.length+1),width-margin-8,bottom+12,9,false,green);
      const image = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.92));
      if (!image || image.type !== 'image/jpeg') throw Error('Could not prepare the PDF page.');
      images.push(new Uint8Array(await image.arrayBuffer()));
    }
    async function room(size) {
      if (y + size <= bottom) return;
      await finish();
      start();
    }
    async function paragraph(value) {
      font(11);
      for (const line of wrap(value,contentWidth)) {
        await room(16);
        text(line,margin,y,11);
        y += 16;
      }
    }
    async function renderTable(headings, entries, columns, caption) {
      const headingRows = rowLines(headings,columns,true);
      const headerHeight = heightOf(headingRows);
      const firstRowHeight = heightOf(rowLines(entries[0],columns,false));
      await room(headerHeight + firstRowHeight + (caption ? 20 : 0));
      if (caption) {
        text(caption,margin,y,13,true,green);
        y += 20;
      }
      drawRow(headingRows,columns,true);
      for (const row of entries) {
        const cells = rowLines(row,columns,false);
        if (y + heightOf(cells) > bottom) {
          await finish();
          start();
          drawRow(headingRows,columns,true);
        }
        drawRow(cells,columns);
      }
      y += 16;
    }
    start();
    for (const {heading, body} of sections) {
      await room(44);
      text(heading,margin,y,13,true,green);
      y += 20;
      await paragraph(body || 'Not recorded');
      y += 8;
    }
    if (comparison?.rows.length) {
      const labelWidth = 202;
      const gradeWidth = (contentWidth-labelWidth)/(comparison.labels.length-1);
      const columns = [labelWidth,...comparison.labels.slice(1).map(() => gradeWidth)];
      await renderTable(comparison.labels,comparison.rows,columns,'Repertory grade comparison');
      await paragraph('Source grades shown. ? = unverified or unavailable. — = absent.');
      y += 12;
    }
    if (rows.length) await renderTable(labels,rows,prescriptionColumns,sections.length ? 'Clinician-entered prescription' : '');
    if (followUp) {
      if (y + 20 > bottom) { await finish(); start(); }
      text('Follow-up Date: ' + followUp,margin,y,11,true);
      y += 20;
    }
    if (followUpNotes) await paragraph(followUpNotes);
    if (y + 40 > bottom) { await finish(); start(); }
    context.strokeStyle = ink;
    context.beginPath();
    context.moveTo(width-margin-134,y+18);
    context.lineTo(width-margin,y+18);
    context.stroke();
    text('Doctor’s Signature',width-margin-124,y+23,10);
    await finish();
    return imagePdf(images);
  }

  window.PHCPrescriptionPdf = {build};
})();
