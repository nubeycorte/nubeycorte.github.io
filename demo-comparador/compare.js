(function (root) {
  'use strict';

  function normalize(value) {
    return String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  const unitAliases = new Map([
    ['u', 'unidad'], ['un', 'unidad'], ['und', 'unidad'], ['unidades', 'unidad'],
    ['cajas', 'caja'], ['bolsas', 'bolsa'], ['bultos', 'bulto'], ['paquetes', 'paquete'],
    ['kg', 'kg'], ['kilo', 'kg'], ['kilos', 'kg'], ['kilogramo', 'kg'], ['kilogramos', 'kg'],
    ['l', 'litro'], ['lt', 'litro'], ['litros', 'litro'], ['m', 'metro'], ['metros', 'metro']
  ]);

  function unitKey(value) {
    const key = normalize(value).replace(/\.$/, '').replace(/\s+/g, ' ');
    return unitAliases.get(key) || key;
  }

  function sku(value) {
    return String(value ?? '').trim().toUpperCase().replace(/[‐‑–—]/g, '-');
  }

  function readRecords(text, delimiter) {
    const records = [];
    let record = [], field = '', quoted = false, closed = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') field += c;
        else if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
        continue;
      }
      if (c === '"' && !field && !closed) { quoted = true; continue; }
      if (c === delimiter || c === '\r' || c === '\n') {
        record.push(field.trim()); field = ''; closed = false;
        if (c !== delimiter) {
          if (c === '\r' && text[i + 1] === '\n') i++;
          if (record.some(Boolean)) records.push(record);
          record = [];
        }
        continue;
      }
      if (closed && c.trim()) throw new Error('Hay texto después de una comilla de cierre.');
      field += c;
    }
    if (quoted) throw new Error('Hay una comilla sin cerrar en el CSV.');
    record.push(field.trim());
    if (record.some(Boolean)) records.push(record);
    return records;
  }

  function parsePrice(input) {
    let text = String(input ?? '').trim().replace(/^(?:ARS\s*|\$\s*)/i, '').trim();
    if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) text = text.replaceAll('.', '').replace(',', '.');
    else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(text)) text = text.replaceAll(',', '');
    else if (/^\d+(?:[,.]\d{1,2})?$/.test(text)) text = text.replace(',', '.');
    else return null;
    const number = Number(text);
    return Number.isFinite(number) && number > 0 && number <= Number.MAX_SAFE_INTEGER / 100 ? number : null;
  }

  function parseCSV(text) {
    text = String(text ?? '').replace(/^\ufeff/, '');
    if (!text.trim()) throw new Error('El archivo está vacío.');
    const required = {
      id: ['id', 'codigo', 'sku', 'codigo producto'], name: ['nombre', 'producto', 'descripcion'],
      unit: ['unidad', 'presentacion'], price: ['precio', 'precio ars', 'costo']
    };
    let records, positions;
    for (const delimiter of [';', ',', '\t']) {
      try {
        const candidate = readRecords(text, delimiter);
        const header = (candidate[0] || []).map(normalize);
        const found = Object.fromEntries(Object.entries(required).map(([key, aliases])=>[key, header.findIndex(h=>aliases.includes(h))]));
        if (Object.values(found).every(i=>i>=0)) { records = candidate; positions = found; break; }
      } catch (_) { /* Try the other supported delimiter. */ }
    }
    if (!records) throw new Error('El CSV debe incluir id, nombre, unidad y precio (o encabezados equivalentes). Revisá las comillas y el separador.');
    if (records.length > 20001) throw new Error('Máximo 20.000 productos por lista.');
    const rows = [], errors = [];
    records.slice(1).forEach((record, index) => {
      const id = sku(record[positions.id]);
      const name = record[positions.name] || '';
      const unit = unitKey(record[positions.unit]);
      const price = parsePrice(record[positions.price]);
      const issues = [];
      if (record.length !== records[0].length) issues.push('cantidad de columnas distinta al encabezado');
      if (!id) issues.push('sin código');
      if (!name) issues.push('sin nombre');
      if (!unit) issues.push('sin unidad');
      if (price===null) issues.push('precio ausente, cero o inválido');
      if (issues.length) errors.push(`Fila ${index+2}: ${issues.join(', ')}.`);
      rows.push({id,name,unit,price,issue:issues.join(', ')});
    });
    return {rows,errors};
  }

  function group(rows) {
    const groups = new Map();
    rows.forEach((row,index)=>{
      const key = row.id ? JSON.stringify([sku(row.id), unitKey(row.unit)]) : `missing:${index}`;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(row);
    });
    return groups;
  }

  function nameKey(value) {
    return normalize(value).replace(/\s+/g,' ');
  }

  function compare(a,b) {
    const left = group(a), right = group(b);
    const leftIds = new Set(a.filter(r=>r.id).map(r=>sku(r.id)));
    const rightIds = new Set(b.filter(r=>r.id).map(r=>sku(r.id)));
    const keys = new Set([...left.keys(),...right.keys()]);
    const results = [];
    for (const key of keys) {
      const x = left.get(key)||[], y = right.get(key)||[];
      // Rows without a SKU can never match, even if their row positions agree.
      if (key.startsWith('missing:')) {
        for (const r of x) results.push({id:r.id,name:r.name,unit:r.unit,a:r.price,b:null,status:'review',note:'Falta código en A.'});
        for (const r of y) results.push({id:r.id,name:r.name,unit:r.unit,a:null,b:r.price,status:'review',note:'Falta código en B.'});
        continue;
      }
      const l=x[0], r=y[0], item=l||r;
      let status='match', note='';
      if (x.length>1||y.length>1) {status='review';note=`Código y unidad duplicados (A: ${x.length}, B: ${y.length}).`;}
      else if (l?.issue||r?.issue||l?.price===null||r?.price===null) {status='review';note=[l?.issue,r?.issue].filter(Boolean).join('; ')||'Precio inválido.';}
      else if ((!l&&leftIds.has(sku(item.id)))||(!r&&rightIds.has(sku(item.id)))) {status='review';note='El mismo código tiene otra presentación en la otra lista.';}
      else if (!l) status='only-b';
      else if (!r) status='only-a';
      else if (nameKey(l.name)!==nameKey(r.name)) {status='review';note=`Descripciones distintas: A: ${l.name} / B: ${r.name}.`;}
      results.push({id:item.id,name:item.name,unit:item.unit,a:x.length===1?l.price:null,b:y.length===1?r.price:null,status,note});
    }
    return results;
  }

  const api={parseCSV,compare};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  else root.SupplierCompare=api;
})(typeof window==='undefined'?globalThis:window);
