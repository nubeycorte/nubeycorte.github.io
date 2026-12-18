/*
 * parser.js — Lector de pedidos en texto libre para el cotizador (demo Nube y Corte).
 * 100 % local: sin API, sin red, sin gastos.
 *
 * window.parseQuote(text, catalog) -> [{ id: string|null, qty: number, query: string }]
 *   catalog: [{ id, name, unit, price, aliases: string[] }]
 *
 * Reglas:
 * - Un renglón/frase por resultado. Separa por saltos de línea, ";" y ", " (coma + espacio).
 *   "2,5" (coma sin espacio) es decimal y no corta.
 * - Cantidad: número con coma o punto decimal ("2,5", "1.5"), "x3", "3x", palabras
 *   (un/una/dos... doce, medio/media, docena). Sin cantidad -> 1. Siempre > 0.
 *   "1.000" (punto + 3 dígitos) se toma como mil.
 * - Producto: coincide por nombre o alias (sin tildes, sin mayúsculas, singular/plural).
 *   Gana la coincidencia más larga. Si dos productos distintos empatan -> id null (ambiguo).
 *   Si nada coincide -> id null. Nunca inventa productos.
 * - Los números que forman parte del alias (ej. "caño 110", "tornillo 6 mm") no se toman como cantidad.
 */
(function (root) {
  'use strict';

  var NUM_WORDS = {
    un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7,
    ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20,
    treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, medio: 0.5, media: 0.5
  };
  // Palabras que no aportan al producto (unidades de compra, relleno).
  var FILLER = new Set(('de del la las el los y con para por x unidad unidades u ud uds un una uno ' +
    'bolsa bolsas caja cajas paquete paquetes pack rollo rollos par pares kg kgs kilo kilos ' +
    'gr grs gramo gramos lt lts litro litros l metro metros mts mt m necesito quiero ' +
    'mandame pasame cotizame cotiza precio porfa favor').split(' '));

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/(\d)\s*(mm|cm|m2|m3)\b/g, '$1 $2')       // "6mm" -> "6 mm"
      .replace(/(\d)\s*["”]/g, '$1 pulgada')               // 1/2" -> pulgada
      .replace(/\bpulgadas?\b|\bpulg\b/g, 'pulgada')
      .replace(/[^a-z0-9.,/\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Singular simple para comparar: "tornillos"->"tornillo", "caños"->"cano", "tubos"->"tubo", "cables"->"cable".
  function sing(t) {
    if (/^\d/.test(t) || t.length <= 3) return t;
    if (/ces$/.test(t)) return t.slice(0, -3) + 'z';      // luces -> luz
    if (/(r|l|n|d)es$/.test(t) && t.length > 5) return t.slice(0, -2); // tornillos no, caños no; "cables"? ver abajo
    if (/s$/.test(t)) return t.slice(0, -1);
    return t;
  }
  function toks(s) {
    return norm(s).split(' ').filter(Boolean).map(sing);
  }

  function parseNumber(str) {
    if (/^\d{1,3}(\.\d{3})+$/.test(str)) return parseFloat(str.replace(/\./g, ''));   // 1.000 -> 1000
    if (/^\d+\/\d+$/.test(str)) { var p = str.split('/'); return +p[1] ? (+p[0]) / (+p[1]) : NaN; }
    return parseFloat(str.replace(',', '.'));
  }

  function splitSegments(text) {
    return String(text == null ? '' : text)
      .split(/\r?\n|;|,(?=\s)|\s+(?:y|mas|más|\+)\s+(?=(?:-?\d|x\d|un(?:a|o)?\b|dos\b|tres\b|cuatro\b|cinco\b|seis\b|siete\b|ocho\b|nueve\b|diez\b|media\b|medio\b))/i)
      .map(function (s) { return s.replace(/^\s*(?:[-*]\s+|[•·]\s*)/, '').trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  // Prepara el catálogo: cada frase (nombre + alias) tokenizada.
  function prepare(catalog) {
    var phrases = [];
    (catalog || []).forEach(function (item) {
      if (!item || item.id == null) return;
      var list = [item.name].concat(item.aliases || []);
      list.forEach(function (ph) {
        var tk = toks(ph);
        if (tk.length) phrases.push({ id: String(item.id), tokens: tk });
      });
    });
    return phrases;
  }

  // Busca la frase como secuencia contigua de tokens; devuelve [inicio, fin) o null.
  function findSeq(hay, needle) {
    outer: for (var i = 0; i + needle.length <= hay.length; i++) {
      for (var j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
      return [i, i + needle.length];
    }
    return null;
  }

  function matchProduct(segTokens, phrases) {
    var best = [];  // {id, score, span}
    phrases.forEach(function (ph) {
      var span = findSeq(segTokens, ph.tokens);
      var score = 0;
      if (span) {
        score = 1000 + ph.tokens.join(' ').length;          // frase exacta contigua
      } else {
        // Todas las palabras significativas de la frase presentes en cualquier orden.
        var sig = ph.tokens.filter(function (t) { return !FILLER.has(t); });
        if (sig.length && sig.every(function (t) { return segTokens.indexOf(t) >= 0; })) {
          score = 500 + sig.join(' ').length;
          span = sig.map(function (t) { return segTokens.indexOf(t); });
        }
      }
      if (score) best.push({ id: ph.id, score: score, span: span });
    });
    if (!best.length) return { id: null, used: [] };
    best.sort(function (a, b) { return b.score - a.score; });
    var top = best[0];
    var rival = best.find(function (b) { return b.id !== top.id && b.score === top.score; });
    if (rival) return { id: null, used: [] };               // ambiguo
    var used = [];
    if (top.span.length === 2 && typeof top.span[0] === 'number' && top.score >= 1000) {
      for (var k = top.span[0]; k < top.span[1]; k++) used.push(k);
    } else used = top.span.slice();
    return { id: top.id, used: used };
  }

  function extractQty(rawTokens, usedIdx) {
    var qty = null, mult = 1;
    for (var i = 0; i < rawTokens.length; i++) {
      if (usedIdx.indexOf(i) >= 0) continue;
      var t = rawTokens[i];
      if (t === 'docena' || t === 'docenas') { mult *= 12; continue; }
      var m = t.match(/^x?(-?\d+(?:[.,]\d+)*(?:\/\d+)?)x?$/);
      if (m && qty === null) {
        // No tomar como cantidad un número seguido de medida (spec, no cantidad).
        var next = rawTokens[i + 1];
        if (next && /^(mm|cm|pulgada|w|v|watt|watts|volt|amp|a)$/.test(next) && usedIdx.indexOf(i + 1) < 0) continue;
        qty = parseNumber(m[1]);
        continue;
      }
      if (qty === null && Object.prototype.hasOwnProperty.call(NUM_WORDS, t)) {
        // "una docena" -> 12; "medio kilo" -> 0.5
        qty = NUM_WORDS[t];
      }
    }
    if (qty === null) qty = 1;
    qty = qty * mult;
    if (!(qty > 0) || !isFinite(qty)) return null;
    return Math.round(qty * 1000) / 1000;
  }

  // A stated purchasing unit must agree with the catalog price unit.
  function unitMatches(segment, product) {
    if (!product) return false;
    var stated = norm(segment).match(/(?:^|\s)(?:x?-?\d+(?:[.,]\d+)*x?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|medio|media)\s+(bolsa|bolsas|litro|litros|lt|lts|metro|metros|mts|unidad|unidades|hora|horas|juego|juegos|kilo|kilos|kg|caja|cajas|paquete|paquetes)\b/);
    if (!stated) return true;
    var unit = stated[1];
    var equivalents = {lt:'litro',lts:'litro',l:'litro',mts:'metro',m:'metro',kg:'kilo',unidades:'unidad',u:'unidad',h:'hora'};
    function canonical(value) { return equivalents[value] || value.replace(/s$/,''); }
    return canonical(unit) === canonical(norm(product.unit));
  }

  function parseQuote(text, catalog) {
    var phrases = prepare(catalog);
    return splitSegments(text).map(function (seg) {
      var raw = norm(seg).split(' ').filter(Boolean);
      var segTok = raw.map(sing);
      var res = matchProduct(segTok, phrases);
      var qty = extractQty(raw, res.used);
      var product = (catalog || []).find(function (p) { return String(p.id) === res.id; });
      return { id: unitMatches(seg, product) ? res.id : null, qty: qty, query: seg };
    });
  }

  root.parseQuote = parseQuote;
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseQuote: parseQuote, _norm: norm, _sing: sing };
})(typeof window !== 'undefined' ? window : globalThis);
