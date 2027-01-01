import { regexStaticAssessment, runRegexDiagnostic, REGEX_RISK_RANK } from "./regex-diagnostics.js";
import { identifyNativeStoryPattern } from "./sidestory-parser.js";
// Freesia Turbo · modules/regex-shield.js (v1.0.0)
// 正则防卡死与加速盾：AST 字面量快筛 + 纯函数跨度 LRU 缓存 + 内置 PikeVM 线性引擎 + Rust WASM 热插拔 + Worker 隔离排毒 + 批量防烧心开关

/* ══════════════════════════════════════════════════════════════════
   § 1. 正则 AST 解析器 + 必填字面量推导 + ReDoS 静态高危识别
   - 严格保真：绝不产生字面量漏判（False Negative），遇到未识别语法自动标记 vmSupported=false
══════════════════════════════════════════════════════════════════ */

function isWordCode(c) {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function isSpaceCode(c) {
  return (
    c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12 ||
    c === 0x00a0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff
  );
}

function isLineTermCode(c) {
  return c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
}

function parseRegexAST(source, flags) {
  const src = String(source || "");
  const len = src.length;
  let pos = 0;
  let groupCount = 0;
  const namedGroups = Object.create(null);
  let hasLookaround = false;
  let hasBackref = false;
  let vmSupported = true;

  function peek() { return pos < len ? src[pos] : ""; }

  function readHex(digits) {
    if (pos + digits > len) return null;
    const sub = src.slice(pos, pos + digits);
    if (!/^[0-9a-fA-F]+$/.test(sub)) return null;
    pos += digits;
    return parseInt(sub, 16);
  }

  function parseEscape(inClass) {
    if (pos >= len) { vmSupported = false; return { type: "char", value: "\\" }; }
    const ch = src[pos++];
    switch (ch) {
      case "n": return { type: "char", value: "\n" };
      case "r": return { type: "char", value: "\r" };
      case "t": return { type: "char", value: "\t" };
      case "f": return { type: "char", value: "\f" };
      case "v": return { type: "char", value: "\v" };
      case "0": return { type: "char", value: "\0" };
      case "d": return { type: "builtin", kind: "d" };
      case "D": return { type: "builtin", kind: "D" };
      case "w": return { type: "builtin", kind: "w" };
      case "W": return { type: "builtin", kind: "W" };
      case "s": return { type: "builtin", kind: "s" };
      case "S": return { type: "builtin", kind: "S" };
      case "b":
        return inClass ? { type: "char", value: "\b" } : { type: "anchor", kind: "b" };
      case "B":
        if (inClass) return { type: "char", value: "B" };
        return { type: "anchor", kind: "B" };
      case "x": {
        const code = readHex(2);
        if (code !== null) return { type: "char", value: String.fromCharCode(code) };
        return { type: "char", value: "x" };
      }
      case "u": {
        if (src[pos] === "{") {
          const closeIdx = src.indexOf("}", pos + 1);
          if (closeIdx !== -1) {
            const hex = src.slice(pos + 1, closeIdx);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              pos = closeIdx + 1;
              const cp = parseInt(hex, 16);
              if (cp > 0xffff) vmSupported = false;
              try { return { type: "char", value: String.fromCodePoint(cp) }; }
              catch (_) { vmSupported = false; return { type: "char", value: "u" }; }
            }
          }
        }
        const code = readHex(4);
        if (code !== null) return { type: "char", value: String.fromCharCode(code) };
        return { type: "char", value: "u" };
      }
      case "p":
      case "P": {
        vmSupported = false;
        if (src[pos] === "{") {
          const end = src.indexOf("}", pos + 1);
          if (end !== -1) pos = end + 1;
        }
        return { type: "unknown" };
      }
      case "k": {
        if (!inClass && src[pos] === "<") {
          const end = src.indexOf(">", pos + 1);
          if (end !== -1) {
            pos = end + 1;
            hasBackref = true;
            vmSupported = false;
            return { type: "backref" };
          }
        }
        return { type: "char", value: "k" };
      }
      default: {
        if (!inClass && ch >= "1" && ch <= "9") {
          while (pos < len && src[pos] >= "0" && src[pos] <= "9") pos++;
          hasBackref = true;
          vmSupported = false;
          return { type: "backref" };
        }
        return { type: "char", value: ch };
      }
    }
  }

  function parseCharClass() {
    pos++; // skip '['
    let negated = false;
    if (peek() === "^") { negated = true; pos++; }
    const parts = [];
    let isAll = false;
    const seenBuiltins = new Set();

    while (pos < len && src[pos] !== "]") {
      let item;
      if (src[pos] === "\\") {
        pos++;
        item = parseEscape(true);
      } else {
        item = { type: "char", value: src[pos++] };
      }

      if (item.type === "char" && pos + 1 < len && src[pos] === "-" && src[pos + 1] !== "]") {
        pos++; // skip '-'
        let endItem;
        if (src[pos] === "\\") {
          pos++;
          endItem = parseEscape(true);
        } else {
          endItem = { type: "char", value: src[pos++] };
        }
        if (endItem.type === "char") {
          parts.push({ type: "range", from: item.value.charCodeAt(0), to: endItem.value.charCodeAt(0) });
        } else {
          parts.push(item, { type: "char", value: "-" }, endItem);
        }
      } else {
        if (item.type === "builtin") seenBuiltins.add(item.kind);
        parts.push(item);
      }
    }
    if (pos < len && src[pos] === "]") pos++;

    if (
      !negated &&
      ((seenBuiltins.has("s") && seenBuiltins.has("S")) ||
        (seenBuiltins.has("d") && seenBuiltins.has("D")) ||
        (seenBuiltins.has("w") && seenBuiltins.has("W")))
    ) {
      isAll = true;
    }

    return { type: "class", negated, parts, isAll };
  }

  function parseQuantifier(atom) {
    if (pos >= len) return atom;
    const ch = src[pos];
    let min = null;
    let max = null;
    if (ch === "*") { min = 0; max = Infinity; pos++; }
    else if (ch === "+") { min = 1; max = Infinity; pos++; }
    else if (ch === "?") { min = 0; max = 1; pos++; }
    else if (ch === "{") {
      const saved = pos;
      pos++;
      let sMin = "";
      while (pos < len && src[pos] >= "0" && src[pos] <= "9") sMin += src[pos++];
      if (sMin.length > 0) {
        if (src[pos] === "}") {
          pos++;
          min = Number(sMin);
          max = min;
        } else if (src[pos] === ",") {
          pos++;
          let sMax = "";
          while (pos < len && src[pos] >= "0" && src[pos] <= "9") sMax += src[pos++];
          if (src[pos] === "}") {
            pos++;
            min = Number(sMin);
            max = sMax.length > 0 ? Number(sMax) : Infinity;
          } else {
            pos = saved;
          }
        } else {
          pos = saved;
        }
      } else {
        pos = saved;
      }
    }
    if (min === null) return atom;
    let lazy = false;
    if (pos < len && src[pos] === "?") {
      lazy = true;
      pos++;
    }
    if (min > 80 || (Number.isFinite(max) && max > 80)) {
      vmSupported = false;
    }
    return { type: "quant", child: atom, min, max, lazy };
  }

  function parseAtom() {
    const ch = src[pos];
    if (ch === "(") {
      pos++;
      let kind = "capture";
      let gIdx = 0;
      let gName = "";
      if (src[pos] === "?") {
        pos++;
        if (src[pos] === ":") {
          pos++;
          kind = "noncapture";
        } else if (src[pos] === "=") {
          pos++;
          kind = "posLookahead";
          hasLookaround = true;
          vmSupported = false;
        } else if (src[pos] === "!") {
          pos++;
          kind = "negLookahead";
          hasLookaround = true;
          vmSupported = false;
        } else if (src[pos] === "<") {
          pos++;
          if (src[pos] === "=") {
            pos++;
            kind = "posLookbehind";
            hasLookaround = true;
            vmSupported = false;
          } else if (src[pos] === "!") {
            pos++;
            kind = "negLookbehind";
            hasLookaround = true;
            vmSupported = false;
          } else {
            const end = src.indexOf(">", pos);
            if (end !== -1) {
              gName = src.slice(pos, end);
              pos = end + 1;
              kind = "named";
              gIdx = ++groupCount;
              namedGroups[gName] = gIdx;
            } else {
              vmSupported = false;
            }
          }
        } else {
          // inline modifiers (?i:...) etc.
          vmSupported = false;
          while (pos < len && src[pos] !== ":" && src[pos] !== ")") pos++;
          if (src[pos] === ":") pos++;
          kind = "noncapture";
        }
      } else {
        gIdx = ++groupCount;
      }
      const body = parseAlt();
      if (pos < len && src[pos] === ")") pos++;
      return { type: "group", kind, index: gIdx, name: gName, child: body };
    }
    if (ch === "[") return parseCharClass();
    if (ch === ".") { pos++; return { type: "any" }; }
    if (ch === "^") { pos++; return { type: "anchor", kind: "^" }; }
    if (ch === "$") { pos++; return { type: "anchor", kind: "$" }; }
    if (ch === "\\") { pos++; return parseEscape(false); }
    pos++;
    return { type: "char", value: ch };
  }

  function parseSeq() {
    const items = [];
    while (pos < len && src[pos] !== ")" && src[pos] !== "|") {
      let atom = parseAtom();
      if (atom.type !== "anchor") {
        atom = parseQuantifier(atom);
      }
      items.push(atom);
    }
    if (items.length === 1) return items[0];
    return { type: "seq", items };
  }

  function parseAlt() {
    const branches = [parseSeq()];
    while (pos < len && src[pos] === "|") {
      pos++;
      branches.push(parseSeq());
    }
    if (branches.length === 1) return branches[0];
    return { type: "alt", branches };
  }

  const root = parseAlt();
  if (flags.includes("u") && /[\uD800-\uDFFF]/.test(src)) {
    vmSupported = false;
  }
  return {
    root,
    groupCount,
    namedGroups,
    hasLookaround,
    hasBackref,
    vmSupported,
  };
}

/* ── 必填字面量快筛推导（100% 数学保真：绝不漏匹配） ── */

function extractRequiredLiterals(ast, ignoreCase) {
  const fold = (s) => (ignoreCase ? s.toLowerCase() : s);

  function walk(node) {
    if (!node) return [];
    switch (node.type) {
      case "char":
        return [[fold(node.value)]];
      case "seq": {
        const clauses = [];
        let buf = "";
        const flush = () => {
          if (buf.length > 0) {
            clauses.push([fold(buf)]);
            buf = "";
          }
        };
        for (let i = 0; i < node.items.length; i++) {
          const it = node.items[i];
          if (it.type === "char") {
            buf += it.value;
          } else {
            flush();
            const sub = walk(it);
            for (let j = 0; j < sub.length; j++) clauses.push(sub[j]);
          }
        }
        flush();
        return clauses;
      }
      case "group": {
        if (node.kind === "capture" || node.kind === "noncapture" || node.kind === "named") {
          return walk(node.child);
        }
        return [];
      }
      case "quant": {
        if (node.min >= 1) return walk(node.child);
        return [];
      }
      case "alt": {
        if (!node.branches.length || node.branches.length > 8) return [];
        const alts = [];
        for (let i = 0; i < node.branches.length; i++) {
          const bClauses = walk(node.branches[i]);
          // Find strongest single-literal clause in this branch
          let best = "";
          for (let j = 0; j < bClauses.length; j++) {
            if (bClauses[j].length === 1 && bClauses[j][0].length > best.length) {
              best = bClauses[j][0];
            }
          }
          if (!best) return [];
          if (!alts.includes(best)) alts.push(best);
        }
        return alts.length > 0 ? [alts] : [];
      }
      default:
        return [];
    }
  }

  const raw = walk(ast.root);
  const keep = [];
  const seen = new Set();
  for (let i = 0; i < raw.length; i++) {
    const clause = raw[i].filter(Boolean);
    if (clause.length === 0) continue;
    const minLen = clause.reduce((m, s) => Math.min(m, s.length), Infinity);
    // 保留长度 >= 2 的锚点，或高区分度结构界定符（如 < > ` { } [ ]）
    const isStrongSingle =
      minLen === 1 && clause.length === 1 && /^[<>`{}\[\]【】「」《》]$/.test(clause[0]);
    if (minLen < 2 && !isStrongSingle) continue;
    const sig = clause.join("\u0001");
    if (seen.has(sig)) continue;
    seen.add(sig);
    keep.push(clause);
  }

  // 把最稀缺/最长的字面量排最前，同时优先放末尾闭合标签（极适合流式未闭合场景）
  keep.sort((a, b) => {
    const aClose = a.some((s) => s.includes("</") || s.startsWith("```")) ? 1 : 0;
    const bClose = b.some((s) => s.includes("</") || s.startsWith("```")) ? 1 : 0;
    if (aClose !== bClose) return bClose - aClose;
    const aMin = a.reduce((m, s) => Math.min(m, s.length), Infinity);
    const bMin = b.reduce((m, s) => Math.min(m, s.length), Infinity);
    return bMin - aMin;
  });

  return keep.slice(0, 8);
}

function passesLiteralPrefilter(clauses, inputStr, ignoreCase) {
  if (!clauses || clauses.length === 0) return true;
  const hay = ignoreCase ? inputStr.toLowerCase() : inputStr;
  for (let i = 0; i < clauses.length; i++) {
    const alts = clauses[i];
    if (alts.length === 1) {
      if (hay.indexOf(alts[0]) === -1) return false;
    } else {
      let hit = false;
      for (let j = 0; j < alts.length; j++) {
        if (hay.indexOf(alts[j]) !== -1) { hit = true; break; }
      }
      if (!hit) return false;
    }
  }
  return true;
}

/* ── 静态 ReDoS 灾难性回溯识别器 ── */

function isWhitespaceOnlyClass(node) {
  if (!node) return false;
  if (node.type === "builtin" && node.kind === "s") return true;
  if (node.type !== "class" || node.negated || node.isAll || node.parts.length === 0) return false;
  return node.parts.every(
    (p) =>
      (p.type === "char" &&
        (p.value === " " ||
          p.value === "\t" ||
          p.value === "\r" ||
          p.value === "\n" ||
          p.value === "\u3000" ||
          p.value === "\xa0" ||
          p.value === "\f" ||
          p.value === "\v")) ||
      (p.type === "builtin" && p.kind === "s")
  );
}

function isSimpleDelimitedNegatedClass(node) {
  // 例如 [^§]*、[^<\r\n]*、[^\r\n]*、[^》§]+ 等小排除集的定界扫描，不属于无界通配
  if (!node || node.type !== "class" || !node.negated || node.isAll) return false;
  if (node.parts.length === 0 || node.parts.length > 4) return false;
  return node.parts.every((p) => p.type === "char");
}

function isWildcardAtom(node) {
  if (!node) return false;
  if (node.type === "any") return true;
  if (node.type === "class") {
    if (isWhitespaceOnlyClass(node)) return false;
    if (isSimpleDelimitedNegatedClass(node)) return false;
    return Boolean(node.isAll || node.negated || node.parts.length >= 2);
  }
  if (node.type === "builtin") return node.kind !== "s";
  if (node.type === "group") return isWildcardAtom(node.child);
  return false;
}

function isTemperedGreedyQuant(quantNode) {
  // 识别 (?:(?!...)[\s\S])*? / (?:(?!...).)*? 等 Tempered Greedy 定界扫描
  if (!quantNode || quantNode.type !== "quant" || quantNode.child?.type !== "group") return false;
  const inner = quantNode.child.child;
  if (!inner || inner.type !== "seq" || inner.items.length !== 2) return false;
  const [first, second] = inner.items;
  if (!first || first.type !== "group" || first.kind !== "negLookahead") return false;
  return Boolean(
    second &&
      (second.type === "any" ||
        second.type === "char" ||
        second.type === "class" ||
        second.type === "builtin")
  );
}

function hasMandatoryDelimiterLiteral(node) {
  if (!node) return false;
  if (node.type === "char") return true;
  if (node.type === "group") {
    if (node.kind === "posLookahead" || node.kind === "negLookahead" ||
        node.kind === "posLookbehind" || node.kind === "negLookbehind") return false;
    return hasMandatoryDelimiterLiteral(node.child);
  }
  if (node.type === "seq") return node.items.some(hasMandatoryDelimiterLiteral);
  if (node.type === "alt") return node.branches.length > 0 && node.branches.every(hasMandatoryDelimiterLiteral);
  return false;
}

function hasStrongLiteralAnchor(source) {
  const s = String(source || "").trim();
  // 如 ^?§\w+§ 或 ^?<tag> 等强字面量锚点开头
  return (
    /^(?:\^(?:\([^)]+\)|\[[^\]]+\]\*)?)?§[A-Za-z0-9_-]{1,24}§/.test(s) ||
    /^(?:\^(?:\([^)]+\)|\[[^\]]+\]\*)?)?<[A-Za-z][A-Za-z0-9_-]{1,24}[>\s]/.test(s)
  );
}

function collectLeadingDisjointTriggerChars(node) {
  if (!node) return null;
  if (node.type === "char") return [node.value];
  if (node.type === "group") {
    if (node.kind === "posLookahead" || node.kind === "negLookahead" ||
        node.kind === "posLookbehind" || node.kind === "negLookbehind") return null;
    return collectLeadingDisjointTriggerChars(node.child);
  }
  if (node.type === "seq") {
    for (const item of node.items) {
      if (!item) continue;
      if (item.type === "anchor") continue;
      return collectLeadingDisjointTriggerChars(item);
    }
    return null;
  }
  if (node.type === "alt") {
    const chars = [];
    for (const br of node.branches) {
      const sub = collectLeadingDisjointTriggerChars(br);
      if (!sub || sub.length === 0) return null;
      for (const ch of sub) chars.push(ch);
    }
    return Array.from(new Set(chars));
  }
  return null;
}

function classExcludesAllTriggers(clsNode, triggerSet) {
  if (!clsNode || clsNode.type !== "class" || clsNode.isAll) return false;
  if (clsNode.negated) {
    const excluded = new Set();
    for (const p of clsNode.parts) {
      if (p.type === "char") excluded.add(p.value);
    }
    for (const t of triggerSet) {
      if (!excluded.has(t)) return false;
    }
    return true;
  }
  // 非否定字符类（如 [ \t\r\n]）：不能包含任何 trigger 字符
  for (const p of clsNode.parts) {
    if (p.type === "char" && triggerSet.has(p.value)) return false;
    if (p.type === "range") {
      for (const t of triggerSet) {
        const code = t.charCodeAt(0);
        if (code >= p.from && code <= p.to) return false;
      }
    }
    if (p.type === "builtin") return false;
  }
  return true;
}

/**
 * 识别经典 Friedl「展开循环」与行首定界注释循环（确定性 O(n)，无指数回溯分支）：
 *   1) (?:<(?!\/?Options>)[^<]*)* / (?:(?:p(?!resent:)|<(?!\/?Memo>))[^p<]*)*
 *   2) (?:#[^\r\n]*\r?\n[ \t\r\n]*)*
 */
function isSafeUnrolledLoopGroup(quantNode) {
  if (!quantNode || quantNode.type !== "quant" || quantNode.child?.type !== "group") return false;
  const inner = quantNode.child.child;
  if (!inner || inner.type !== "seq" || inner.items.length < 2) return false;

  // 允许循环前导存在可选水平空白 [ \t\u3000\xa0]*，只要后面紧跟互斥的非空白触发字面量（如 「...」\n）
  let startIdx = 0;
  let hasLeadingWs = false;
  if (
    inner.items[0]?.type === "quant" &&
    isWhitespaceOnlyClass(inner.items[0].child) &&
    inner.items.length >= 3
  ) {
    hasLeadingWs = true;
    startIdx = 1;
  }

  const triggers = collectLeadingDisjointTriggerChars(inner.items[startIdx]);
  if (!triggers || triggers.length === 0) return false;
  if (hasLeadingWs && triggers.some((t) => t === " " || t === "\t" || t === "\r" || t === "\n" || t === "\u3000" || t === "\xa0")) {
    return false;
  }
  const triggerSet = new Set(triggers);

  // 校验触发首字符与循环尾段互斥，且内部无其他复杂嵌套量词或万能通配
  let allDisjoint = true;
  let sawLineBreak = false;
  let sawLineBodyQuant = false;
  let hasDisallowed = false;

  function checkTail(node) {
    if (!node || hasDisallowed) return;
    switch (node.type) {
      case "anchor":
        return;
      case "char":
        if (node.value === "\n") sawLineBreak = true;
        return;
      case "any":
      case "builtin":
      case "backref":
      case "unknown":
        hasDisallowed = true;
        return;
      case "class":
        if (!classExcludesAllTriggers(node, triggerSet)) allDisjoint = false;
        return;
      case "group":
        if (node.kind === "posLookahead" || node.kind === "negLookahead" ||
            node.kind === "posLookbehind" || node.kind === "negLookbehind") return;
        checkTail(node.child);
        return;
      case "seq":
        for (const it of node.items) checkTail(it);
        return;
      case "alt":
        for (const br of node.branches) checkTail(br);
        return;
      case "quant": {
        const ch = node.child;
        if (ch.type === "char") {
          if (Number.isFinite(node.max) && node.max <= 1) return;
          if (!triggerSet.has(ch.value)) return;
          hasDisallowed = true;
          return;
        }
        if (ch.type === "class") {
          if (classExcludesAllTriggers(ch, triggerSet)) return;
          // 允许单条定界行注释体 [^\r\n]* 後接 \n
          if (
            !sawLineBodyQuant &&
            ch.negated &&
            !ch.isAll &&
            ch.parts.some((p) => p.type === "char" && p.value === "\n") &&
            ch.parts.some((p) => p.type === "char" && p.value === "\r")
          ) {
            sawLineBodyQuant = true;
            allDisjoint = false;
            return;
          }
          hasDisallowed = true;
          return;
        }
        hasDisallowed = true;
        return;
      }
      default:
        hasDisallowed = true;
    }
  }

  for (let i = startIdx + 1; i < inner.items.length; i++) {
    checkTail(inner.items[i]);
    if (hasDisallowed) return false;
  }

  if (allDisjoint) return true;
  // 行首非空白字符 + 单行 [^\r\n]* + \n + 尾部纯空白
  const nonWsTriggers = triggers.every((t) => t !== " " && t !== "\t" && t !== "\r" && t !== "\n");
  return Boolean(nonWsTriggers && sawLineBodyQuant && sawLineBreak);
}

function canMatchEmpty(node) {
  if (!node) return true;
  switch (node.type) {
    case "anchor": return true;
    case "char":
    case "any":
    case "class":
    case "builtin": return false;
    case "quant": return node.min === 0 || canMatchEmpty(node.child);
    case "group":
      if (node.kind === "posLookahead" || node.kind === "negLookahead" ||
          node.kind === "posLookbehind" || node.kind === "negLookbehind") return true;
      return canMatchEmpty(node.child);
    case "seq": return node.items.every(canMatchEmpty);
    case "alt": return node.branches.some(canMatchEmpty);
    default: return true;
  }
}

function analyzeReDoSHazard(ast, source) {
  const reasons = [];
  const strongAnchor = hasStrongLiteralAnchor(source);

  function walk(node, inQuant, outerHasDelimiter, inLookaround = false) {
    if (!node) return;
    if (node.type === "quant") {
      const unbounded = !Number.isFinite(node.max) || (node.max - node.min >= 4);
      const repeating = !Number.isFinite(node.max) || (node.max - node.min >= 2);
      if (!inQuant && unbounded && isSafeUnrolledLoopGroup(node)) {
        return;
      }
      if (!inQuant && unbounded && isTemperedGreedyQuant(node)) {
        // Tempered Greedy 若已有限定上限 {0,N}、处于前瞻/后顾断言内、或有强字面量锚点，不作高回溯告警；仅无界无锚点时提示平方级长文偏慢
        if (
          !Number.isFinite(node.max) &&
          !inLookaround &&
          !strongAnchor &&
          !reasons.includes("高回溯风险(平方级/长文偏慢)")
        ) {
          reasons.push("高回溯风险(平方级/长文偏慢)");
        }
        return;
      }
      if (inQuant && unbounded) {
        const label = outerHasDelimiter
          ? "高回溯风险(平方级/长文偏慢)"
          : "嵌套量词(指数级回溯风险)";
        if (!reasons.includes(label)) {
          reasons.push(label);
        }
      }
      if (unbounded && canMatchEmpty(node.child)) {
        if (!reasons.includes("可空子表达式被无限重复")) {
          reasons.push("可空子表达式被无限重复");
        }
      }
      if (repeating && node.child?.type === "group" && node.child.child?.type === "alt") {
        const branches = node.child.child.branches;
        const wildCnt = branches.filter((b) => isWildcardAtom(b) || b.type === "quant").length;
        // 互斥分支（如 \s | <\/tag>）不算重叠通配
        const leading = branches.map(collectLeadingDisjointTriggerChars);
        const allDisjointAlts =
          leading.every((x) => Array.isArray(x) && x.length > 0) &&
          new Set(leading.flat()).size === leading.flat().length;
        if (!allDisjointAlts && wildCnt >= 1 && branches.length >= 2) {
          if (!reasons.includes("重复分支含通配/重叠匹配")) {
            reasons.push("重复分支含通配/重叠匹配");
          }
        }
      }
      const nextDelimiter = outerHasDelimiter || hasMandatoryDelimiterLiteral(node.child);
      walk(node.child, inQuant || repeating, nextDelimiter, inLookaround);
      return;
    }
    if (node.type === "seq") {
      let wildQuants = 0;
      let adjacentWild = false;
      let prevWasWildQuant = false;
      for (let i = 0; i < node.items.length; i++) {
        const it = node.items[i];
        const isWQ =
          it.type === "quant" &&
          !Number.isFinite(it.max) &&
          isWildcardAtom(it.child);
        if (isWQ) {
          wildQuants += 1;
          if (prevWasWildQuant) adjacentWild = true;
        }
        prevWasWildQuant = isWQ;
        walk(it, inQuant, outerHasDelimiter, inLookaround);
      }
      if (adjacentWild && !reasons.includes("相邻无限通配符(多项式爆炸)")) {
        reasons.push("相邻无限通配符(多项式爆炸)");
      } else if (wildQuants >= (strongAnchor ? 5 : 3) && !reasons.includes(`多段无限通配(${wildQuants}处)`)) {
        reasons.push(`多段无限通配(${wildQuants}处)`);
      }
      return;
    }
    if (node.type === "alt") {
      for (let i = 0; i < node.branches.length; i++) walk(node.branches[i], inQuant, outerHasDelimiter, inLookaround);
      return;
    }
    if (node.type === "group") {
      const nextLookaround =
        inLookaround ||
        node.kind === "posLookahead" ||
        node.kind === "negLookahead" ||
        node.kind === "posLookbehind" ||
        node.kind === "negLookbehind";
      walk(node.child, inQuant, outerHasDelimiter, nextLookaround);
    }
  }

  walk(ast.root, false, false);
  if (
    source.length > 420 &&
    reasons.length === 0 &&
    !strongAnchor &&
    /(?:\.\*|\.\+|\[\\s\\S\][*+]|\[\\S\\s\][*+]|\[\\w\\W\][*+]|\[\\W\\w\][*+])/.test(source)
  ) {
    reasons.push(`超长复杂正则(${source.length}字符)`);
  }
  return {
    hazardous: reasons.length > 0,
    reasons,
  };
}

function parseRuleRegexParts(findRegexStr) {
  const raw = String(findRegexStr || "");
  const m = raw.match(/^\/([\s\S]*)\/([a-z]*)$/);
  if (m) return { source: m[1], flags: m[2] };
  return { source: raw, flags: "g" };
}

// Radar diagnostics intentionally do not replace analyzeReDoSHazard: the live
// shield keeps its conservative dispatch/fuse criteria even when a report is LOW.
function diagnosticGroup(node) {
  return node?.type === "group" && ["capture", "noncapture"].includes(node.kind);
}
function unwrapDiagnosticGroup(node) {
  while (diagnosticGroup(node)) node = node.child;
  return node;
}
function diagnosticItems(node) {
  node = unwrapDiagnosticGroup(node);
  return node?.type === "seq" ? node.items : node ? [node] : [];
}
function isAssertion(node) {
  return node?.type === "group" && /lookahead|lookbehind/i.test(node.kind);
}
function unboundedQuant(node) {
  node = unwrapDiagnosticGroup(node);
  return node?.type === "quant" && !Number.isFinite(node.max) ? node : null;
}
function wideDiagnosticQuant(node) {
  const q = unboundedQuant(node);
  const atom = unwrapDiagnosticGroup(q?.child);
  return q && (atom?.type === "any" || atom?.type === "class" && atom.isAll);
}
const WS_DIAGNOSTIC_CHARS = new Set([" ", "\t", "\r", "\n", "\u3000", "\xa0", "\f", "\v"]);
function isWhitespaceOnlyAtom(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return false;
  if (node.type === "char") return WS_DIAGNOSTIC_CHARS.has(node.value);
  if (node.type === "builtin") return node.kind === "s";
  if (node.type === "class") return isWhitespaceOnlyClass(node);
  if (node.type === "quant") return isWhitespaceOnlyAtom(node.child);
  if (node.type === "seq") return node.items.length > 0 && node.items.every(isWhitespaceOnlyAtom);
  if (node.type === "alt") return node.branches.length > 0 && node.branches.every(isWhitespaceOnlyAtom);
  return false;
}
function collectWhitespaceChars(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return new Set();
  if (node.type === "char") return WS_DIAGNOSTIC_CHARS.has(node.value) ? new Set([node.value]) : new Set();
  if (node.type === "builtin") return node.kind === "s" ? new Set(WS_DIAGNOSTIC_CHARS) : new Set();
  if (node.type === "class") {
    if (!isWhitespaceOnlyClass(node)) return new Set();
    const out = new Set();
    for (const p of node.parts) {
      if (p.type === "char" && WS_DIAGNOSTIC_CHARS.has(p.value)) out.add(p.value);
      else if (p.type === "builtin" && p.kind === "s") {
        for (const ch of WS_DIAGNOSTIC_CHARS) out.add(ch);
      }
    }
    return out;
  }
  if (node.type === "quant") return collectWhitespaceChars(node.child);
  if (node.type === "seq") {
    const out = new Set();
    for (const it of node.items) {
      for (const ch of collectWhitespaceChars(it)) out.add(ch);
    }
    return out;
  }
  if (node.type === "alt") {
    const out = new Set();
    for (const b of node.branches) {
      for (const ch of collectWhitespaceChars(b)) out.add(ch);
    }
    return out;
  }
  return new Set();
}
function whitespaceOverlapChars(leftNode, rightNode) {
  const left = collectWhitespaceChars(leftNode);
  if (left.size === 0) return new Set();
  const right = collectWhitespaceChars(rightNode);
  const shared = new Set();
  for (const ch of left) {
    if (right.has(ch)) shared.add(ch);
  }
  return shared;
}
function atomExplicitlyHasNewline(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return false;
  if (node.type === "char") return node.value === "\n";
  if (node.type === "class") {
    return !node.negated && !node.isAll && node.parts.some(
      (p) => (p.type === "char" && p.value === "\n") || (p.type === "range" && p.from <= 10 && 10 <= p.to)
    );
  }
  if (node.type === "quant") return atomExplicitlyHasNewline(node.child);
  if (node.type === "seq") return node.items.some(atomExplicitlyHasNewline);
  if (node.type === "alt") return node.branches.some(atomExplicitlyHasNewline);
  return false;
}
function whitespaceDiagnosticQuant(node) {
  const q = unboundedQuant(node);
  if (q) return isWhitespaceOnlyAtom(q.child);
  const u = unwrapDiagnosticGroup(node);
  if (u?.type === "seq") return u.items.every(isWhitespaceOnlyAtom) && u.items.some(whitespaceDiagnosticQuant);
  return false;
}
function isBoundedWhitespaceItem(node) {
  const u = unwrapDiagnosticGroup(node);
  return Boolean(u && !whitespaceDiagnosticQuant(u) && isWhitespaceOnlyAtom(u));
}
function isLeadingSkippablePrefix(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return false;
  if (node.type === "anchor" || isAssertion(node)) return true;
  if (isWhitespaceOnlyAtom(node)) return true;
  if (node.type === "quant") return isLeadingSkippablePrefix(node.child);
  if (node.type === "seq") return node.items.length > 0 && node.items.every(isLeadingSkippablePrefix);
  if (node.type === "alt") return node.branches.length > 0 && node.branches.every(isLeadingSkippablePrefix);
  return false;
}
function literalChoices(node, limit = 24) {
  node = unwrapDiagnosticGroup(node);
  if (node?.type === "char") return [node.value];
  if (node?.type === "alt") {
    const out = [];
    for (const b of node.branches) {
      const choices = literalChoices(b, limit);
      if (!choices || out.length + choices.length > limit) return null;
      out.push(...choices);
    }
    return out;
  }
  if (node?.type === "seq") {
    let out = [""];
    for (const it of node.items) {
      const choices = literalChoices(it, limit);
      if (!choices || out.length * choices.length > limit) return null;
      out = out.flatMap(a => choices.map(b => a + b));
    }
    return out;
  }
  return null;
}
function readTagAt(items, i, closing = false) {
  if (items[i]?.type !== "char" || items[i].value !== "<") return [];
  let j = i + 1;
  if (closing) {
    if (items[j]?.type !== "char" || items[j].value !== "/") return [];
    j++;
  }
  let names = [];
  const first = literalChoices(items[j]);
  if (!first || !first.every(s => /^[a-zA-Z][\w-]*$/.test(s))) return [];
  names = first;
  for (j++; j < items.length; j++) {
    const part = items[j];
    if (part.type !== "char" || !/^[\w-]$/.test(part.value)) break;
    names = names.map(n => n + part.value);
  }
  return names.filter(n => n.length <= 64);
}
function leadingDiagnosticTags(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return { tags: [], strong: false };
  if (node.type === "alt") {
    const branches = node.branches.map(leadingDiagnosticTags);
    return { tags: [...new Set(branches.flatMap(b => b.tags))], strong: branches.every(b => b.strong) };
  }
  const items = diagnosticItems(node);
  let fence = false;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.type === "char" && it.value === "<") {
      const tags = readTagAt(items, i);
      return { tags, strong: tags.length > 0 };
    }
    if (it.type === "anchor" || isAssertion(it)) continue;
    if (it.type === "char" && it.value === "`") { fence = true; continue; }
    if (isLeadingSkippablePrefix(it)) continue;
    if (fence && it.type === "quant" && it.child.type === "class" && !it.child.negated) continue;
    if (diagnosticGroup(it) || it.type === "alt") {
      const nested = leadingDiagnosticTags(it);
      if (nested.strong) return nested;
      if (nested.tags.length) return nested;
    }
    // Optional fence wrapper is harmless for anchor discovery; an optional tag
    // alone is not a strong anchor, so only skip optional prefix wrappers.
    if (it.type === "quant" && it.min === 0 && it.max === 1) {
      const inner = diagnosticItems(it.child);
      if (inner[0]?.type === "char" && inner[0].value === "`") continue;
    }
    break;
  }
  return { tags: [], strong: false };
}
function closingDiagnosticTags(node, out = new Set()) {
  if (!node || node.type === "group" && /negLook/.test(node.kind)) return out;
  if (node.type === "seq") {
    for (let i = 0; i < node.items.length; i++) {
      for (const tag of readTagAt(node.items, i, true)) out.add(tag);
      closingDiagnosticTags(node.items[i], out);
    }
  } else if (node.type === "alt") {
    node.branches.forEach(b => closingDiagnosticTags(b, out));
  } else if (node.child) closingDiagnosticTags(node.child, out);
  return out;
}
function hasUnboundedCrossLine(node, flags) {
  if (!node) return false;
  const q = unboundedQuant(node);
  if (q) {
    const atom = unwrapDiagnosticGroup(q.child);
    if (atom?.type === "class" && atom.isAll || atom?.type === "any" && flags.includes("s")) return true;
    if (isTemperedGreedyQuant(q)) {
      const body = q.child.child.items[1];
      if (body.type === "class" && body.isAll || body.type === "any" && flags.includes("s")) return true;
    }
  }
  if (node.type === "seq") return node.items.some(n => hasUnboundedCrossLine(n, flags));
  if (node.type === "alt") return node.branches.some(n => hasUnboundedCrossLine(n, flags));
  return !!node.child && hasUnboundedCrossLine(node.child, flags);
}
// A repeated token is deterministic when each alternative is a single
// non-tag character or a distinct literal tag with only local whitespace
// before its mandatory >. No quantifier can repartition token boundaries.
function isDelimitedTagTokenLoop(node) {
  const inner = unwrapDiagnosticGroup(node.child);
  if (inner?.type !== "alt") return false;
  const prefixes = [];
  let chars = null;
  for (const branch of inner.branches) {
    const items = diagnosticItems(branch);
    if (items.length === 1 && items[0].type === "class" && classExcludesAllTriggers(items[0], new Set(["<"]))) {
      if (chars) return false;
      chars = items[0];
      continue;
    }
    if (items[0]?.value !== "<" || items.at(-1)?.value !== ">") return false;
    let names = [""];
    let j = 1;
    if (items[j]?.type === "quant" && items[j].max === 1 && items[j].child?.value === "/") {
      names = ["", "/"]; j++;
    } else if (items[j]?.value === "/") { names = ["/"]; j++; }
    let letters = "";
    while (items[j]?.type === "char" && /^[a-zA-Z0-9_-]$/.test(items[j].value)) letters += items[j++].value;
    if (!letters) return false;
    if (items[j]?.type === "quant" && isWhitespaceOnlyClass(items[j].child)) j++;
    if (items[j]?.type === "quant" && items[j].max === 1 && items[j].child?.value === "/") j++;
    if (j !== items.length - 1) return false;
    for (const p of names) prefixes.push((p + letters).toLowerCase());
  }
  return prefixes.length > 0 && new Set(prefixes).size === prefixes.length;
}

function isDelimitedLineTokenLoop(node) {
  const items = diagnosticItems(node.child);
  let i = 0;
  if (items[i]?.type === "quant" && items[i].max === 1 && items[i].child?.value === "\r") i++;
  if (items[i++]?.value !== "\n") return false;
  while (isAssertion(items[i])) i++;
  if (i !== items.length - 1) return false;
  const q = unboundedQuant(items[i]);
  if (!q) return false;
  const atom = isTemperedGreedyQuant(q) ? q.child.child.items[1] : unwrapDiagnosticGroup(q.child);
  return classExcludesAllTriggers(atom, new Set(["\r", "\n"]));
}
function hasLeadingTerminator(node) {
  node = unwrapDiagnosticGroup(node);
  if (node?.type === "alt") return node.branches.every(hasLeadingTerminator);
  const first = diagnosticItems(node)[0];
  return first?.type === "char" || first?.type === "quant" && first.min > 0 && first.child?.type === "char";
}

function seqEndsWithClosingTag(items, endIdx) {
  if (!Array.isArray(items) || endIdx <= 0) return false;
  const last = items[endIdx - 1];
  if (diagnosticGroup(last) || unwrapDiagnosticGroup(last)?.type === "alt") {
    return nodeEndsWithClosingTag(last);
  }
  let k = endIdx - 1;
  if (items[k]?.type !== "char" || items[k].value !== ">") return false;
  k--;
  while (k >= 0 && whitespaceDiagnosticQuant(items[k])) k--;
  let rightmostValid = false;
  let leftmostChoices = null;
  while (k >= 0) {
    const cur = items[k];
    if (cur?.type === "char" && /^[\w-]$/.test(cur.value)) {
      rightmostValid = true;
      leftmostChoices = [cur.value];
      k--;
      continue;
    }
    const choices = literalChoices(cur);
    if (choices && choices.every((s) => /^[\w-]+$/.test(s))) {
      rightmostValid = true;
      leftmostChoices = choices;
      k--;
      continue;
    }
    break;
  }
  if (!rightmostValid || !leftmostChoices || !leftmostChoices.every((s) => /^[a-zA-Z]/.test(s))) return false;
  if (k < 1) return false;
  return (
    items[k]?.type === "char" &&
    items[k].value === "/" &&
    items[k - 1]?.type === "char" &&
    items[k - 1].value === "<"
  );
}
function nodeEndsWithClosingTag(node) {
  node = unwrapDiagnosticGroup(node);
  if (!node) return false;
  if (node.type === "alt") return node.branches.length > 0 && node.branches.every(nodeEndsWithClosingTag);
  if (node.type === "seq") return seqEndsWithClosingTag(node.items, node.items.length);
  return false;
}
function isTailWildcardMatchesAny(node, flags) {
  const q = unboundedQuant(node);
  if (!q || q.min !== 0) return false;
  const atom = unwrapDiagnosticGroup(q.child);
  return Boolean((atom?.type === "class" && atom.isAll) || (atom?.type === "any" && flags.includes("s")));
}
function isTailEndAnchoredAfterClosingTag(items, i, atEnd, trailingEndAnchor, prevEndsWithClosingTag, flags) {
  const hasClosingBefore = i > 0 ? seqEndsWithClosingTag(items, i) : prevEndsWithClosingTag;
  if (!hasClosingBefore) return false;
  const it = items[i];
  if (isTailWildcardMatchesAny(it, flags)) {
    if (atEnd && i === items.length - 2) {
      const next = unwrapDiagnosticGroup(items[i + 1]);
      if (next?.type === "anchor" && next.kind === "$") return true;
    }
    if (i === items.length - 1 && trailingEndAnchor) return true;
  }
  const u = unwrapDiagnosticGroup(it);
  if (atEnd && i === items.length - 1 && u?.type === "seq" && u.items.length === 2) {
    const endAnchor = unwrapDiagnosticGroup(u.items[1]);
    if (isTailWildcardMatchesAny(u.items[0], flags) && endAnchor?.type === "anchor" && endAnchor.kind === "$") {
      return true;
    }
  }
  return false;
}

// Summarize only consuming paths. Groups are transparent, alternatives take
// max rather than sum, and assertions are inspected independently (zero width).
// A trailing [\s\S]*$ (or .*$ with /s) directly after a literal closing tag is
// anchored to end-of-match and does not participate in failure backtracking.
function wildcardPaths(node, memo, atEnd = true, trailingEndAnchor = false, prevEndsWithClosingTag = false, flags = "") {
  node = unwrapDiagnosticGroup(node);
  if (!node || isAssertion(node)) return 0;
  if (memo.has(node)) return memo.get(node);
  let count = 0;
  if (wideDiagnosticQuant(node)) count = 1;
  else if (node.type === "seq") {
    for (let i = 0; i < node.items.length; i++) {
      const it = node.items[i];
      if (isTailEndAnchoredAfterClosingTag(node.items, i, atEnd, trailingEndAnchor, prevEndsWithClosingTag, flags)) {
        continue;
      }
      const itemAtEnd = atEnd && i === node.items.length - 1;
      const itemTrailingEndAnchor =
        (i === node.items.length - 1 && trailingEndAnchor) ||
        (atEnd && i === node.items.length - 2 && unwrapDiagnosticGroup(node.items[i + 1])?.type === "anchor" && unwrapDiagnosticGroup(node.items[i + 1]).kind === "$");
      const itemPrevClosing = i > 0 ? seqEndsWithClosingTag(node.items, i) : prevEndsWithClosingTag;
      count += wildcardPaths(it, memo, itemAtEnd, itemTrailingEndAnchor, itemPrevClosing, flags);
    }
  } else if (node.type === "alt") {
    count = node.branches.reduce(
      (max, b) => Math.max(max, wildcardPaths(b, memo, atEnd, trailingEndAnchor, prevEndsWithClosingTag, flags)),
      0
    );
  } else if (node.type === "quant" && node.max === 1) {
    count = wildcardPaths(node.child, memo, atEnd, trailingEndAnchor, prevEndsWithClosingTag, flags);
  }
  memo.set(node, count);
  return count;
}

export function analyzeRegexDiagnostics(findStr) {
  const { source, flags } = parseRuleRegexParts(findStr);
  const features = { source, flags, tags: [], closingTags: [], strongAnchor: false, whitespaceSandwich: false,
    whitespaceSandwichNewline: false, weakLookahead: false, weakClosingTags: [], tempered: false, unanchoredTempered: false,
    serialWildcards: 0, serialProbeTokens: [], adjacentWildcards: false, nested: false, delimitedNested: false,
    overlappingBranches: false, wideWhitespace: false, complex: source.length > 420, parseFailed: false };
  if (!source) return features;
  try {
    const ast = parseRegexAST(source, flags);
    const leading = leadingDiagnosticTags(ast.root);
    features.tags = leading.tags;
    features.strongAnchor = leading.strong;
    features.closingTags = [...closingDiagnosticTags(ast.root)];
    const pathCounts = new WeakMap();
    wildcardPaths(ast.root, pathCounts, true, false, false, flags);
    function inspectAssertions(node) {
      if (!node) return;
      if (isAssertion(node)) { walk(node.child, false, false, true); return; }
      if (node.type === "seq") node.items.forEach(inspectAssertions);
      else if (node.type === "alt") node.branches.forEach(inspectAssertions);
      else if (node.child) inspectAssertions(node.child);
    }
    function walk(node, repeated = false, outerDelimiter = false, anchored = false, candidate = false, seqContext = null) {
      node = unwrapDiagnosticGroup(node);
      if (!node) return;
      features.serialWildcards = Math.max(features.serialWildcards, wildcardPaths(node, pathCounts, false, false, false, flags));
      if (node.type === "alt") {
        for (const b of node.branches) walk(b, repeated, outerDelimiter, anchored, candidate);
      } else if (node.type === "seq") {
        const items = node.items;
        let prefixAnchored = anchored;
        let consuming = candidate;
        let onePosition = false;
        let lineOverlap = 0;
        const seqAtEnd = seqContext ? seqContext.atEnd : node === unwrapDiagnosticGroup(ast.root);
        const seqTrailingEnd = seqContext ? seqContext.trailingEndAnchor : false;
        const seqPrevClosing = seqContext ? seqContext.prevEndsWithClosingTag : false;
        // Literal delimiters *between* wide segments are useful poison
        // sample ingredients; omit the terminal suffix to force failure.
        const wideIndices = items
          .map((it, i) =>
            wideDiagnosticQuant(it) &&
            !isTailEndAnchoredAfterClosingTag(items, i, seqAtEnd, seqTrailingEnd, seqPrevClosing, flags)
              ? i
              : -1
          )
          .filter(i => i >= 0);
        for (let k = 1; k < wideIndices.length && features.serialProbeTokens.length < 8; k++) {
          let token = "";
          for (const it of items.slice(wideIndices[k-1]+1, wideIndices[k])) {
            const literal = literalChoices(it, 4)?.[0];
            if (literal == null) break;
            token += literal;
            if (token.length > 64) break;
          }
          if (token && token.length <= 64 && !features.serialProbeTokens.includes(token)) features.serialProbeTokens.push(token);
        }
        for (let i = 0; i < items.length; i++) {
          const it = items[i], n = unwrapDiagnosticGroup(it);
          if (n.type === "anchor" && n.kind === "^" && !flags.includes("m")) onePosition = true;
          if (readTagAt(items, i).length || leadingDiagnosticTags(it).strong) prefixAnchored = true;
          if (whitespaceDiagnosticQuant(it) && wideDiagnosticQuant(items[i+1])) {
            let rightIdx = i + 2;
            while (rightIdx < items.length && isBoundedWhitespaceItem(items[rightIdx])) rightIdx++;
            if (rightIdx < items.length && whitespaceDiagnosticQuant(items[rightIdx])) {
              const sharedWs = whitespaceOverlapChars(it, items[rightIdx]);
              if (sharedWs.size > 0) {
                features.whitespaceSandwich = true;
                if (
                  sharedWs.has("\n") &&
                  (atomExplicitlyHasNewline(it) ||
                    atomExplicitlyHasNewline(items[rightIdx]) ||
                    (i > 0 && atomExplicitlyHasNewline(items[i - 1])) ||
                    items.slice(i + 2, rightIdx).some(atomExplicitlyHasNewline))
                ) {
                  features.whitespaceSandwichNewline = true;
                }
              }
            }
          }
          if (wideDiagnosticQuant(it) && wideDiagnosticQuant(items[i+1])) features.adjacentWildcards = true;
          const q = unboundedQuant(it);
          if (q && unwrapDiagnosticGroup(q.child)?.type === "class" && unwrapDiagnosticGroup(q.child).negated &&
              unwrapDiagnosticGroup(q.child).parts.some(p => p.value === "\n") && whitespaceDiagnosticQuant(items[i+1])) lineOverlap++;
          if (lineOverlap >= 2) features.wideWhitespace = true;
          const childSeqCtx = {
            atEnd: seqAtEnd && i === items.length - 1,
            trailingEndAnchor:
              (i === items.length - 1 && seqTrailingEnd) ||
              (seqAtEnd && i === items.length - 2 && unwrapDiagnosticGroup(items[i + 1])?.type === "anchor" && unwrapDiagnosticGroup(items[i + 1]).kind === "$"),
            prevEndsWithClosingTag: i > 0 ? seqEndsWithClosingTag(items, i) : seqPrevClosing,
          };
          walk(it, repeated, outerDelimiter, prefixAnchored || onePosition, consuming, childSeqCtx);
          if (!isAssertion(n) && n.type !== "anchor" && !canMatchEmpty(n)) consuming = true;
        }
      } else if (node.type === "quant") {
        const repeating = !Number.isFinite(node.max) || node.max - node.min >= 2;
        const unbounded = !Number.isFinite(node.max) || node.max - node.min >= 4;
        if (isTemperedGreedyQuant(node)) {
          features.tempered = true;
          const assertion = node.child.child.items[0];
          if (!hasLeadingTerminator(assertion.child)) features.unanchoredTempered = true;
          if (repeated && unbounded) features.nested = true;
          // The assertion consumes no characters; nested quantifiers within
          // it are independent, not repeats of the outer token.
          walk(assertion.child, false, false, true);
          return;
        }
        if (!repeated && unbounded && (isSafeUnrolledLoopGroup(node) || isDelimitedTagTokenLoop(node) || isDelimitedLineTokenLoop(node))) {
          inspectAssertions(node.child);
          return;
        }
        if (repeated && unbounded) {
          if (outerDelimiter) features.delimitedNested = true;
          else features.nested = true;
        }
        if (unbounded && canMatchEmpty(node.child)) features.nested = true;
        const inner = unwrapDiagnosticGroup(node.child);
        if (repeating && inner?.type === "alt") {
          const lead = inner.branches.map(collectLeadingDisjointTriggerChars);
          if (lead.every(a => a?.length) && new Set(lead.flat()).size !== lead.flat().length ||
              inner.branches.some(b => wideDiagnosticQuant(b) || isWildcardAtom(b)) && !lead.every(a => a?.length)) features.overlappingBranches = true;
        }
        walk(node.child, repeated || repeating, outerDelimiter || hasMandatoryDelimiterLiteral(node.child), anchored, candidate);
      } else if (isAssertion(node)) {
        if (node.kind === "posLookahead" && candidate && !anchored && hasUnboundedCrossLine(node.child, flags)) {
          const tags = [...closingDiagnosticTags(node.child)];
          if (tags.length) {
            features.weakLookahead = true;
            features.weakClosingTags.push(...tags);
          }
        }
        walk(node.child, false, false, true);
      }
    }
    walk(ast.root);
    const story = features.nested && identifyNativeStoryPattern(findStr);
    if (story) {
      // Depth is unrolled to four levels. The text atom rejects a story
      // delimiter, and quoted attributes cannot consume unquoted text.
      // Only correct the nesting heuristic, never runtime shield dispatch.
      features.nested = features.delimitedNested = false;
      features.story = story;
      features.tags = [...new Set([...story.names, ...features.tags])];
    }
    if (features.serialWildcards === 2 && !flags.includes("m")) {
      const tags = source.match(/<[\p{L}_][\p{L}\p{N}_-]{0,63}>/gu);
      const close = features.closingTags[0];
      if (tags?.length === 1 && close && source === String.raw`^[\s\S]*?(${tags[0]}[\s\S]*?<\/${close}>)[\s\S]*$`) {
        features.extraction = true;
        features.tags = [tags[0].slice(1, -1)];
      }
    }
    features.weakClosingTags = [...new Set(features.weakClosingTags)];
    // Delimited line loops preceding a weak lookahead are a separate scanning
    // issue, not evidence of exponential backtracking by themselves.
    features.complex ||= features.tempered || features.serialWildcards >= 2;
  } catch (_) { features.parseFailed = true; }
  return features;
}

export function analyzeRegexPatternReDoS(findStr) {
  const f = analyzeRegexDiagnostics(findStr);
  const clues = regexStaticAssessment(f);
  return clues.redos;
}

export function createRegexShield({ settingsStore, baseUrl } = {}) {
  const WIN = window;
  const DOC = document;
  // Exact, extension-owned sentinel patterns only. Share the existing provider
  // seam instead of stacking wrappers or patching native RegExp APIs.
  const scopedTransforms = new Map();
  const VERSION = "1.0.0";
  const NS = "freesia-turbo-regex";
  const BATCH_BAR_ID = "freesia-turbo-batch-bar";
  const STORAGE_KEY = "st-regex-shield-v1-prefs";
  const IDB_NAME = "st-regex-shield-v1-wasm-db";
  const IDB_STORE = "blobs";
  const IDB_WASM_KEY = "st_regex_shield_wasm";
  const SHIELD_TAG = Symbol.for("freesia.turbo.regex.wrapped");
  const REGEX_CONTAINERS = {
    saved_regex_scripts: 0,
    saved_scoped_scripts: 1,
    saved_preset_scripts: 2,
  };

  const DEFAULTS = {
    enabled: false,
    literalPrefilter: true,
    spanCache: true,
    redosGuard: true,
    workerQuarantine: true,
    batchToggle: true,
    batchDelayMs: 1200,
    listRenderOpt: true,
    slowPromoteMs: 80,
    wasmBacktrackLimit: 500000,
  };

  function loadPrefs() {
    if (settingsStore) {
      const saved = settingsStore.get("regexShield");
      if (saved && typeof saved === "object") return { ...DEFAULTS, ...saved };
    }
    try {
      const raw = WIN.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return { ...DEFAULTS, ...parsed };
      }
    } catch (_) {}
    return { ...DEFAULTS };
  }

  const prefs = loadPrefs();
  const onTT = () => Boolean(WIN.__TAURITAVERN__ || WIN.__TAURITAVERN_HOST__);
  let sampleTarget = null, preparing = null;
  let hookEpoch = 0;
  function observeTimings(target) {
    sampleTarget = target;
    return () => { if (sampleTarget === target) sampleTarget = null; };
  }

  function savePrefs() {
    if (settingsStore) {
      settingsStore.set("regexShield", { ...prefs });
    }
    try {
      WIN.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const stats = {
    totalCalls: 0,
    prefilterSkips: 0,
    cacheHitsNoMatch: 0,
    cacheHitsMatched: 0,
    pikeVmRuns: 0,
    wasmRuns: 0,
    workerOffloads: 0,
    trippedBlocks: 0,
    newTrips: 0,
    batchMergedClicks: 0,
  };

  const state = {
    ready: false,
    booted: false,
    hookMode: "未连接",
    engine: null,
    provider: null,
    providerMethodName: "",
    origProviderMethod: null,
    globalAbort: null,
    listeners: new Set(),

    compiledMeta: new Map(),
    spanCache: new Map(),
    spanCacheBytes: 0,
    SPAN_CACHE_MAX_ENTRIES: 4000,
    SPAN_CACHE_MAX_BYTES: 16 * 1024 * 1024,

    trippedMap: new Map(),
    runtimePromoted: new Set(),
    workerPending: new Set(),
    workerResults: new Map(),
    workerResultBytes: 0,

    worker: null,
    workerQueue: [],
    workerBusy: false,
    scanRunning: false,
    scanAbort: null,
    scanResults: [],
    scanAllResults: [],
    scanMeta: null,
    scanSummary: "",

    pendingToggles: new Map(),
    batchTimer: null,
    batchDeadline: 0,
    batchRaf: null,
    batchFlushing: false,

    wasmStatus: "未加载（内置 PikeVM + Worker 自动托底）",
    wasmReady: false,
    wasmSource: "",
    wasmBytesLen: 0,
    wasmInst: null,
    wasmEnc: new WIN.TextEncoder(),
    wasmDec: new WIN.TextDecoder("utf-8"),

    cleaned: false,
  };

  function log(...args) {
    console.log(`[Freesia Turbo · 正则盾 v${VERSION}]`, ...args);
  }

  function notifyChange() {
    for (const fn of state.listeners) {
      try { fn(); } catch (_) {}
    }
  }

  function nowTimeStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function fmtBytes(b) {
    if (!Number.isFinite(b) || b <= 0) return "0 B";
    if (b >= 1024 * 1024) return `${(b / 1024 / 1024).toFixed(2)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${Math.round(b)} B`;
  }

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    const len = str.length;
    for (let i = 0; i < len; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  }

  function getSTContext() {
    try { return WIN.SillyTavern?.getContext?.() || null; }
    catch (_) { return null; }
  }

  function toast(level, msg, title = "Freesia 加速侠 · 正则盾") {
    try {
      if (WIN.toastr && typeof WIN.toastr[level] === "function") {
        WIN.toastr[level](msg, title, { timeOut: 4500 });
      }
    } catch (_) {}
  }

  /* ══════════════════════════════════════════════════════════════════
     § 2. 内置纯 JS Thompson NFA / PikeVM 线性时间引擎（零编译防死机）
     - 严格 O(N * M) 复杂度 + 400,000 步 / 35ms 硬熔断，绝不可能发生指数级卡死
     - 完整支持贪婪/懒惰量词、捕获组、命名捕获组、字符类、锚点、g/i/m/s 标志
  ══════════════════════════════════════════════════════════════════ */

  const OP_MATCH = 0;
  const OP_CHAR = 1;
  const OP_ANY = 2;
  const OP_CLASS = 3;
  const OP_SPLIT = 4;
  const OP_JMP = 5;
  const OP_SAVE = 6;
  const OP_ASSERT = 7;

  function buildClassMatcher(node, ignoreCase) {
    if (node.isAll) return () => true;
    const singles = new Set();
    const ranges = [];
    const builtins = [];

    for (let i = 0; i < node.parts.length; i++) {
      const p = node.parts[i];
      if (p.type === "char") {
        const c = p.value.charCodeAt(0);
        if (ignoreCase) {
          singles.add(p.value.toLowerCase().charCodeAt(0));
          singles.add(p.value.toUpperCase().charCodeAt(0));
        } else {
          singles.add(c);
        }
      } else if (p.type === "range") {
        ranges.push([p.from, p.to]);
      } else if (p.type === "builtin") {
        builtins.push(p.kind);
      }
    }

    const neg = node.negated;
    return (chCode, chLowerCode, chUpperCode) => {
      let hit = singles.has(chCode);
      if (!hit && ranges.length > 0) {
        for (let i = 0; i < ranges.length; i++) {
          const [lo, hi] = ranges[i];
          if (
            (chCode >= lo && chCode <= hi) ||
            (ignoreCase && ((chLowerCode >= lo && chLowerCode <= hi) || (chUpperCode >= lo && chUpperCode <= hi)))
          ) {
            hit = true;
            break;
          }
        }
      }
      if (!hit && builtins.length > 0) {
        for (let i = 0; i < builtins.length; i++) {
          const k = builtins[i];
          if (
            (k === "d" && chCode >= 48 && chCode <= 57) ||
            (k === "D" && !(chCode >= 48 && chCode <= 57)) ||
            (k === "w" && isWordCode(chCode)) ||
            (k === "W" && !isWordCode(chCode)) ||
            (k === "s" && isSpaceCode(chCode)) ||
            (k === "S" && !isSpaceCode(chCode))
          ) {
            hit = true;
            break;
          }
        }
      }
      return neg ? !hit : hit;
    };
  }

  function compilePikeVM(ast, flags) {
    if (!ast.vmSupported) return null;
    const ignoreCase = flags.includes("i");
    const multiline = flags.includes("m");
    const dotAll = flags.includes("s");
    const prog = [];

    // Prefix lazy `.*?` for unanchored leftmost-first search:
    // 0: SPLIT(3, 1)  (try match at current pos BEFORE skipping char)
    // 1: ANY(true)
    // 2: JMP(0)
    // 3: SAVE(0)
    prog.push({ op: OP_SPLIT, x: 3, y: 1 });
    prog.push({ op: OP_ANY, dotAll: true });
    prog.push({ op: OP_JMP, x: 0 });
    prog.push({ op: OP_SAVE, slot: 0 });

    function emit(node) {
      if (!node) return;
      switch (node.type) {
        case "char": {
          const ch = node.value;
          prog.push({
            op: OP_CHAR,
            c1: ignoreCase ? ch.toLowerCase().charCodeAt(0) : ch.charCodeAt(0),
            c2: ignoreCase ? ch.toUpperCase().charCodeAt(0) : ch.charCodeAt(0),
            ignoreCase,
          });
          return;
        }
        case "any":
          prog.push({ op: OP_ANY, dotAll });
          return;
        case "builtin": {
          const fn = buildClassMatcher({ negated: false, isAll: false, parts: [node] }, ignoreCase);
          prog.push({ op: OP_CLASS, fn });
          return;
        }
        case "class": {
          const fn = buildClassMatcher(node, ignoreCase);
          prog.push({ op: OP_CLASS, fn });
          return;
        }
        case "anchor":
          prog.push({ op: OP_ASSERT, kind: node.kind, multiline });
          return;
        case "seq":
          for (let i = 0; i < node.items.length; i++) emit(node.items[i]);
          return;
        case "group": {
          if (node.kind === "capture" || node.kind === "named") {
            prog.push({ op: OP_SAVE, slot: node.index * 2 });
            emit(node.child);
            prog.push({ op: OP_SAVE, slot: node.index * 2 + 1 });
          } else {
            emit(node.child);
          }
          return;
        }
        case "alt": {
          const jumps = [];
          for (let i = 0; i < node.branches.length; i++) {
            const isLast = i === node.branches.length - 1;
            let splitIdx = -1;
            if (!isLast) {
              splitIdx = prog.length;
              prog.push({ op: OP_SPLIT, x: splitIdx + 1, y: 0 });
            }
            emit(node.branches[i]);
            if (!isLast) {
              jumps.push(prog.length);
              prog.push({ op: OP_JMP, x: 0 });
              prog[splitIdx].y = prog.length;
            }
          }
          const endPc = prog.length;
          for (let i = 0; i < jumps.length; i++) prog[jumps[i]].x = endPc;
          return;
        }
        case "quant": {
          const { child, min, max, lazy } = node;
          // Required repetitions `min`
          for (let i = 0; i < min; i++) emit(child);
          if (!Number.isFinite(max)) {
            // Optional loop `*` after `min`
            const loopStart = prog.length;
            const split = { op: OP_SPLIT, x: 0, y: 0 };
            prog.push(split);
            const bodyStart = prog.length;
            emit(child);
            prog.push({ op: OP_JMP, x: loopStart });
            const outPc = prog.length;
            if (lazy) {
              split.x = outPc;
              split.y = bodyStart;
            } else {
              split.x = bodyStart;
              split.y = outPc;
            }
          } else {
            // Bounded optional repetitions `max - min`
            const optCount = Math.max(0, max - min);
            for (let i = 0; i < optCount; i++) {
              const split = { op: OP_SPLIT, x: 0, y: 0 };
              prog.push(split);
              const bodyStart = prog.length;
              emit(child);
              const outPc = prog.length;
              if (lazy) {
                split.x = outPc;
                split.y = bodyStart;
              } else {
                split.x = bodyStart;
                split.y = outPc;
              }
            }
          }
          return;
        }
      }
    }

    emit(ast.root);
    prog.push({ op: OP_SAVE, slot: 1 });
    prog.push({ op: OP_MATCH });

    if (prog.length > 2500) return null; // Too large to simulate safely in JS

    const numSlots = (ast.groupCount + 1) * 2;
    return {
      prog,
      numSlots,
      groupCount: ast.groupCount,
      namedGroups: ast.namedGroups,
      ignoreCase,
      global: flags.includes("g"),
    };
  }

  function runPikeVMSingle(vm, str, startPos, budget) {
    const prog = vm.prog;
    const plen = prog.length;
    const slen = str.length;
    const visited = new Int32Array(plen);
    let gen = 1;
    const tStart = WIN.performance.now();

    function checkAnchor(kind, multiline, pos) {
      if (kind === "^") {
        if (pos === 0) return true;
        return multiline && isLineTermCode(str.charCodeAt(pos - 1));
      }
      if (kind === "$") {
        if (pos === slen) return true;
        return multiline && isLineTermCode(str.charCodeAt(pos));
      }
      const leftWord = pos > 0 && isWordCode(str.charCodeAt(pos - 1));
      const rightWord = pos < slen && isWordCode(str.charCodeAt(pos));
      if (kind === "b") return leftWord !== rightWord;
      return leftWord === rightWord;
    }

    function addThread(list, pc, saved, sp) {
      const stack = [{ pc, saved }];
      while (stack.length > 0) {
        if (++budget.steps > budget.maxSteps) {
          throw new Error("PIKEVM_STEP_LIMIT");
        }
        if ((budget.steps & 4095) === 0 && WIN.performance.now() - tStart > budget.maxMs) {
          throw new Error("PIKEVM_TIME_LIMIT");
        }
        const cur = stack.pop();
        const curPc = cur.pc;
        if (visited[curPc] === gen) continue;
        visited[curPc] = gen;

        const inst = prog[curPc];
        if (inst.op === OP_JMP) {
          stack.push({ pc: inst.x, saved: cur.saved });
        } else if (inst.op === OP_SPLIT) {
          // Push lower-priority y first so higher-priority x pops first
          stack.push({ pc: inst.y, saved: cur.saved });
          stack.push({ pc: inst.x, saved: cur.saved });
        } else if (inst.op === OP_SAVE) {
          const copy = cur.saved.slice();
          copy[inst.slot] = sp;
          stack.push({ pc: curPc + 1, saved: copy });
        } else if (inst.op === OP_ASSERT) {
          if (checkAnchor(inst.kind, inst.multiline, sp)) {
            stack.push({ pc: curPc + 1, saved: cur.saved });
          }
        } else {
          list.push({ pc: curPc, saved: cur.saved });
        }
      }
    }

    let clist = [];
    let nlist = [];
    const initSaved = new Int32Array(vm.numSlots);
    initSaved.fill(-1);
    addThread(clist, 0, initSaved, startPos);

    let bestSaved = null;

    for (let sp = startPos; sp <= slen; sp++) {
      if (clist.length === 0) break;
      const hasChar = sp < slen;
      const chCode = hasChar ? str.charCodeAt(sp) : -1;
      let chLow = chCode;
      let chUp = chCode;
      if (hasChar && vm.ignoreCase) {
        const s1 = str[sp];
        chLow = s1.toLowerCase().charCodeAt(0);
        chUp = s1.toUpperCase().charCodeAt(0);
      }

      gen++;
      nlist.length = 0;

      for (let t = 0; t < clist.length; t++) {
        const th = clist[t];
        const inst = prog[th.pc];
        if (inst.op === OP_MATCH) {
          bestSaved = th.saved;
          // Stop lower-priority threads at this step (preserves greedy/lazy leftmost-first!)
          break;
        }
        if (!hasChar) continue;
        let matched = false;
        if (inst.op === OP_CHAR) {
          matched = inst.ignoreCase ? (chCode === inst.c1 || chCode === inst.c2) : chCode === inst.c1;
        } else if (inst.op === OP_ANY) {
          matched = inst.dotAll || !isLineTermCode(chCode);
        } else if (inst.op === OP_CLASS) {
          matched = inst.fn(chCode, chLow, chUp);
        }
        if (matched) {
          addThread(nlist, th.pc + 1, th.saved, sp + 1);
        }
      }

      const tmp = clist;
      clist = nlist;
      nlist = tmp;
    }

    if (!bestSaved) return null;
    const mStart = bestSaved[0];
    const mEnd = bestSaved[1];
    if (mStart < 0 || mEnd < mStart) return null;

    const groups = new Array(vm.groupCount + 1);
    groups[0] = str.slice(mStart, mEnd);
    for (let g = 1; g <= vm.groupCount; g++) {
      const gs = bestSaved[g * 2];
      const ge = bestSaved[g * 2 + 1];
      groups[g] = gs >= 0 && ge >= gs ? str.slice(gs, ge) : undefined;
    }

    let named = undefined;
    const nk = Object.keys(vm.namedGroups);
    if (nk.length > 0) {
      named = Object.create(null);
      for (let i = 0; i < nk.length; i++) {
        named[nk[i]] = groups[vm.namedGroups[nk[i]]];
      }
    }

    return { start: mStart, end: mEnd, groups, namedGroups: named };
  }

  function runPikeVMAll(vm, str) {
    const budget = { steps: 0, maxSteps: 450000, maxMs: 38 };
    const spans = [];
    let pos = 0;
    const maxLoops = vm.global ? 5000 : 1;

    for (let iter = 0; iter < maxLoops; iter++) {
      if (pos > str.length) break;
      const m = runPikeVMSingle(vm, str, pos, budget);
      if (!m) break;
      spans.push(m);
      if (!vm.global) break;
      pos = m.end === m.start ? m.end + 1 : m.end;
    }
    return spans;
  }

  /* ══════════════════════════════════════════════════════════════════
     § 3. Rust `fancy-regex` WASM 同步引擎接入层 + IndexedDB 持久化
     - 单文件纯 ABI：`alloc(size)` / `dealloc(ptr, size)` /
       `regex_find_all_json(patPtr, patLen, flgPtr, flgLen, txtPtr, txtLen, limit)`
     - 输出长度通过 `last_result_len()` 读取，返回 JSON 格式 UTF-16 匹配跨度或熔断码
  ══════════════════════════════════════════════════════════════════ */

  function openWasmDB() {
    return new Promise((resolve, reject) => {
      try {
        const req = WIN.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
  }

  async function saveWasmBytesToDB(arrayBuffer) {
    const db = await openWasmDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(arrayBuffer, IDB_WASM_KEY);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async function loadWasmBytesFromDB() {
    const db = await openWasmDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_WASM_KEY);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  async function clearWasmBytesFromDB() {
    const db = await openWasmDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(IDB_WASM_KEY);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async function instantiateWasmBuffer(buffer) {
    const { instance } = await WIN.WebAssembly.instantiate(buffer, {});
    const exp = instance.exports;
    if (
      !exp ||
      !exp.memory ||
      typeof exp.alloc !== "function" ||
      typeof exp.dealloc !== "function" ||
      typeof exp.regex_find_all_json !== "function" ||
      typeof exp.last_result_len !== "function"
    ) {
      throw new Error("WASM 导出签名不匹配，请使用配套 st-regex-wasm-shield 工程编译的 st_regex_shield.wasm");
    }
    state.wasmInst = instance;
    state.wasmReady = true;
    state.wasmBytesLen = buffer.byteLength;
    state.wasmStatus = `已就绪 (${fmtBytes(buffer.byteLength)} · 步数熔断上限 ${prefs.wasmBacktrackLimit.toLocaleString()})`;
    notifyChange();
    return true;
  }

  function runWasmFindAll(source, flags, inputStr, namedGroupsMap) {
    if (!state.wasmReady || !state.wasmInst) return { ok: false, reason: "not-loaded" };
    const exp = state.wasmInst.exports;
    const patBytes = state.wasmEnc.encode(source);
    const flgBytes = state.wasmEnc.encode(flags);
    const txtBytes = state.wasmEnc.encode(inputStr);

    const patPtr = exp.alloc(patBytes.length || 1);
    const flgPtr = exp.alloc(flgBytes.length || 1);
    const txtPtr = exp.alloc(txtBytes.length || 1);
    let resPtr = 0;
    let resLen = 0;

    try {
      new Uint8Array(exp.memory.buffer, patPtr, patBytes.length).set(patBytes);
      new Uint8Array(exp.memory.buffer, flgPtr, flgBytes.length).set(flgBytes);
      new Uint8Array(exp.memory.buffer, txtPtr, txtBytes.length).set(txtBytes);

      resPtr = exp.regex_find_all_json(
        patPtr, patBytes.length,
        flgPtr, flgBytes.length,
        txtPtr, txtBytes.length,
        Math.max(10000, Number(prefs.wasmBacktrackLimit) || 500000)
      );
      resLen = exp.last_result_len();
      const rawJson = state.wasmDec.decode(new Uint8Array(exp.memory.buffer, resPtr, resLen));
      const parsed = JSON.parse(rawJson);

      if (parsed.status === "limit") {
        return { ok: false, reason: "backtrack_limit" };
      }
      if (parsed.status !== "ok") {
        return { ok: false, reason: parsed.error || "compile_error" };
      }

      const namedKeys = namedGroupsMap ? Object.keys(namedGroupsMap) : [];
      const spans = (parsed.matches || []).map((m) => {
        const groups = (m.g || []).map((pair) =>
          pair && pair[0] >= 0 && pair[1] >= pair[0] ? inputStr.slice(pair[0], pair[1]) : undefined
        );
        let namedGroups = undefined;
        if (namedKeys.length > 0) {
          namedGroups = Object.create(null);
          for (let i = 0; i < namedKeys.length; i++) {
            namedGroups[namedKeys[i]] = groups[namedGroupsMap[namedKeys[i]]];
          }
        }
        return { start: m.s, end: m.e, groups, namedGroups };
      });
      return { ok: true, spans };
    } catch (err) {
      return { ok: false, reason: String(err?.message || err) };
    } finally {
      try { exp.dealloc(patPtr, patBytes.length || 1); } catch (_) {}
      try { exp.dealloc(flgPtr, flgBytes.length || 1); } catch (_) {}
      try { exp.dealloc(txtPtr, txtBytes.length || 1); } catch (_) {}
      if (resPtr && resLen) {
        try { exp.dealloc(resPtr, resLen); } catch (_) {}
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 4. 独立 Web Worker 离屏隔离与一键全库排毒引擎
     - 用于：1) 未加载 WASM 时隔离含环视/反向引用的高危正则（超时强杀 Worker）
             2) 一键全库排毒体检（用近期聊天 + 50%/75% 截断半截文本实测）
  ══════════════════════════════════════════════════════════════════ */

  const WORKER_URL = new URL("./regex-worker.js", import.meta.url).href;

  function killWorker() {
    if (state.worker) {
      try { state.worker.terminate(); } catch (_) {}
      state.worker = null;
    }
    state.workerBusy = false;
  }

  function ensureWorker() {
    if (state.worker) return state.worker;
    state.worker = new WIN.Worker(WORKER_URL);
    return state.worker;
  }

  function runInWorkerIsolated(source, flags, input, budgetMs = 150, collectSpans = true) {
    return new Promise((resolve) => {
      state.workerQueue.push({ source, flags, input, budgetMs, collectSpans, resolve });
      drainWorkerQueue();
    });
  }

  function drainWorkerQueue() {
    if (state.workerBusy || state.workerQueue.length === 0) return;
    state.workerBusy = true;
    const job = state.workerQueue.shift();
    const jobId = Math.random().toString(36).slice(2);
    let settled = false;
    let timer = null;
    let w;
    try {
      w = ensureWorker();
    } catch (err) {
      state.workerBusy = false;
      job.resolve({ ok: false, unavailable: true, error: String(err) });
      drainWorkerQueue();
      return;
    }

    const effectiveBudgetMs =
      job.input && job.input.length >= 50000
        ? Math.max(Number(job.budgetMs) || 150, 280)
        : Number(job.budgetMs) || 150;

    let bootTimer = null;
    const done = (res) => {
      if (settled) return;
      settled = true;
      if (bootTimer !== null) WIN.clearTimeout(bootTimer);
      if (timer !== null) WIN.clearTimeout(timer);
      if (w) {
        w.onmessage = null;
        w.onerror = null;
      }
      state.workerBusy = false;
      job.resolve(res);
      drainWorkerQueue();
    };

    const startExecBudgetTimer = () => {
      if (settled || timer !== null) return;
      if (bootTimer !== null) {
        WIN.clearTimeout(bootTimer);
        bootTimer = null;
      }
      timer = WIN.setTimeout(() => {
        killWorker();
        done({ ok: false, timeout: true, budgetMs: effectiveBudgetMs });
      }, effectiveBudgetMs);
    };

    w.onmessage = (ev) => {
      if (ev.data?.id !== jobId) return;
      if (ev.data?.type === "started") {
        startExecBudgetTimer();
        return;
      }
      done(ev.data);
    };
    w.onerror = (ev) => {
      killWorker();
      done({ ok: false, error: String(ev?.message || "worker error") });
    };

    // 冷启动/调度保护：等待 Worker 回执 started 后再启动 150ms（>50KB 为 280ms）执行熔断计时；若 1500ms 仍未启动则兜底强杀
    bootTimer = WIN.setTimeout(() => {
      killWorker();
      done({ ok: false, timeout: true, budgetMs: effectiveBudgetMs, coldStartTimeout: true });
    }, 1500);

    try {
      w.postMessage({
        id: jobId,
        source: job.source,
        flags: job.flags,
        input: job.input,
        collectSpans: job.collectSpans,
      });
    } catch (err) {
      killWorker();
      done({ ok: false, error: String(err) });
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     § 5. 匹配跨度替换器 + LRU 缓存 + 熔断管理
  ══════════════════════════════════════════════════════════════════ */

  function expandSubstitution(template, str, start, end, groups, namedGroups) {
    if (!template.includes("$")) return template;
    let out = "";
    for (let i = 0; i < template.length; i++) {
      const ch = template[i];
      if (ch !== "$" || i + 1 >= template.length) {
        out += ch;
        continue;
      }
      const next = template[i + 1];
      if (next === "$") { out += "$"; i++; }
      else if (next === "&") { out += groups[0] ?? ""; i++; }
      else if (next === "`") { out += str.slice(0, start); i++; }
      else if (next === "'") { out += str.slice(end); i++; }
      else if (next === "<" && namedGroups) {
        const close = template.indexOf(">", i + 2);
        if (close !== -1) {
          const nm = template.slice(i + 2, close);
          out += namedGroups[nm] ?? "";
          i = close;
        } else {
          out += "$";
        }
      } else if (next >= "0" && next <= "9") {
        let numStr = next;
        if (i + 2 < template.length && template[i + 2] >= "0" && template[i + 2] <= "9") {
          const two = Number(next + template[i + 2]);
          if (two > 0 && two < groups.length) {
            numStr = next + template[i + 2];
          }
        }
        const idx = Number(numStr);
        if (idx > 0 && idx < groups.length) {
          out += groups[idx] ?? "";
          i += numStr.length;
        } else {
          out += "$";
        }
      } else {
        out += "$";
      }
    }
    return out;
  }

  function applySpansReplace(inputStr, spans, replacer) {
    if (!spans || spans.length === 0) return inputStr;
    const isFn = typeof replacer === "function";
    const repStr = isFn ? "" : String(replacer);
    let out = "";
    let last = 0;
    for (let i = 0; i < spans.length; i++) {
      const m = spans[i];
      if (m.start < last) continue;
      out += inputStr.slice(last, m.start);
      if (isFn) {
        const args = m.groups.slice();
        args.push(m.start, inputStr);
        if (m.namedGroups) args.push(m.namedGroups);
        out += String(replacer.apply(undefined, args));
      } else {
        out += expandSubstitution(repStr, inputStr, m.start, m.end, m.groups, m.namedGroups);
      }
      last = m.end;
    }
    out += inputStr.slice(last);
    return out;
  }

  function makeSpanCacheKey(patternKey, inputStr) {
    const len = inputStr.length;
    const head = inputStr.slice(0, 24);
    const tail = len > 24 ? inputStr.slice(-24) : "";
    return `${patternKey}|${len}|${fnv1aHex(inputStr)}|${head}|${tail}`;
  }

  function getCachedSpans(cacheKey, inputStr) {
    const hit = state.spanCache.get(cacheKey);
    if (!hit) return undefined;
    if (hit.strLen !== inputStr.length) return undefined;
    if (hit.head !== inputStr.slice(0, 24)) return undefined;
    if (inputStr.length > 24 && hit.tail !== inputStr.slice(-24)) return undefined;
    // LRU touch
    state.spanCache.delete(cacheKey);
    state.spanCache.set(cacheKey, hit);
    return hit.spans;
  }

  function estimateSpanBytes(cacheKey, spans) {
    let byteCost = 128 + cacheKey.length * 2 + 96 * spans.length;
    for (let i = 0; i < spans.length; i++) {
      const gs = spans[i].groups;
      for (let j = 0; j < gs.length; j++) {
        if (typeof gs[j] === "string") byteCost += gs[j].length * 2;
      }
    }
    return byteCost;
  }

  // This handoff used to keep every result even after spanCache evicted it.
  // The latest result must still be usable when the ordinary cache is off.
  function rememberWorkerResult(key, result) {
    const bytes = estimateSpanBytes(key, result.spans);
    const previous = state.workerResults.get(key);
    if (previous) {
      state.workerResultBytes -= previous.bytes;
      state.workerResults.delete(key);
    }
    state.workerResults.set(key, { ...result, bytes });
    state.workerResultBytes += bytes;
    while (state.workerResults.size > 256 ||
           (state.workerResultBytes > 4 * 1024 * 1024 && state.workerResults.size > 1)) {
      const [oldest, row] = state.workerResults.entries().next().value;
      state.workerResults.delete(oldest);
      state.workerResultBytes -= row.bytes;
    }
  }

  function setCachedSpans(cacheKey, inputStr, spans) {
    const byteCost = estimateSpanBytes(cacheKey, spans);
    const prev = state.spanCache.get(cacheKey);
    if (prev) {
      state.spanCacheBytes = Math.max(0, state.spanCacheBytes - prev.byteCost);
      state.spanCache.delete(cacheKey);
    }
    state.spanCache.set(cacheKey, {
      strLen: inputStr.length,
      head: inputStr.slice(0, 24),
      tail: inputStr.length > 24 ? inputStr.slice(-24) : "",
      spans,
      byteCost,
    });
    state.spanCacheBytes += byteCost;

    while (
      state.spanCache.size > state.SPAN_CACHE_MAX_ENTRIES ||
      (state.spanCacheBytes > state.SPAN_CACHE_MAX_BYTES && state.spanCache.size > 1)
    ) {
      const oldestKey = state.spanCache.keys().next().value;
      const oldestVal = state.spanCache.get(oldestKey);
      state.spanCache.delete(oldestKey);
      if (oldestVal) state.spanCacheBytes = Math.max(0, state.spanCacheBytes - oldestVal.byteCost);
    }
  }

  function findRuleNamesByPattern(source, flags) {
    const names = [];
    try {
      if (!state.engine?.getScriptsByType || !state.engine?.SCRIPT_TYPES) return names;
      const rawSlash = `/${source}/${flags}`;
      for (const type of Object.values(state.engine.SCRIPT_TYPES)) {
        const list = state.engine.getScriptsByType(type) || [];
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (!r || !r.findRegex) continue;
          if (r.findRegex === source || r.findRegex === rawSlash || r.findRegex.includes(source.slice(0, 48))) {
            names.push({
              type,
              id: r.id,
              name: r.scriptName || "未命名正则",
              disabled: Boolean(r.disabled),
            });
          }
        }
      }
    } catch (_) {}
    return names;
  }

  function tripCircuitBreaker(patternKey, source, flags, reason, detail) {
    const existing = state.trippedMap.get(patternKey);
    if (existing) {
      existing.trips += 1;
      existing.lastAt = nowTimeStr();
      existing.detail = detail || existing.detail;
      notifyChange();
      return;
    }
    stats.newTrips++;
    const ruleNames = findRuleNamesByPattern(source, flags);
    state.trippedMap.set(patternKey, {
      patternKey,
      source,
      flags,
      reason,
      detail,
      trips: 1,
      lastAt: nowTimeStr(),
      ruleNames,
    });
    const label = ruleNames.length > 0 ? ruleNames.map((x) => `「${x.name}」`).join("、") : source.slice(0, 40);
    log(`🔥 已自动熔断高危毒正则：${label} (${reason})`, detail);
    toast("warning", `已拦截并熔断卡死风险正则：${label}（${reason}），酒馆已受到保护！`, "正则防卡死熔断");
    notifyChange();
  }

  function getCompiledMeta(nativeRe) {
    const source = nativeRe.source;
    const flags = nativeRe.flags;
    const patternKey = `/${source}/${flags}`;
    let meta = state.compiledMeta.get(patternKey);
    if (meta) return meta;

    const ast = parseRegexAST(source, flags);
    const ignoreCase = flags.includes("i");
    const requiredLiterals = extractRequiredLiterals(ast, ignoreCase);
    const hazard = analyzeReDoSHazard(ast, source);
    let pikeVm = null;
    if (hazard.hazardous && ast.vmSupported) {
      pikeVm = compilePikeVM(ast, flags);
    }

    meta = {
      patternKey,
      source,
      flags,
      ignoreCase,
      global: flags.includes("g"),
      sticky: flags.includes("y"),
      ast,
      requiredLiterals,
      hazardous: hazard.hazardous,
      hazardReasons: hazard.reasons,
      pikeVm,
    };
    state.compiledMeta.set(patternKey, meta);
    return meta;
  }

  function collectNativeSpans(nativeRe, inputStr) {
    const isGlobal = nativeRe.global;
    nativeRe.lastIndex = 0;
    if (!isGlobal) {
      const m = WIN.RegExp.prototype.exec.call(nativeRe, inputStr);
      nativeRe.lastIndex = 0;
      if (!m) return [];
      const groups = new Array(m.length);
      for (let i = 0; i < m.length; i++) groups[i] = m[i];
      return [{
        start: m.index,
        end: m.index + m[0].length,
        groups,
        namedGroups: m.groups ? { ...m.groups } : undefined,
      }];
    }
    const spans = [];
    let guard = 0;
    while (guard++ < 5000) {
      const m = WIN.RegExp.prototype.exec.call(nativeRe, inputStr);
      if (!m) break;
      const groups = new Array(m.length);
      for (let i = 0; i < m.length; i++) groups[i] = m[i];
      spans.push({
        start: m.index,
        end: m.index + m[0].length,
        groups,
        namedGroups: m.groups ? { ...m.groups } : undefined,
      });
      if (m[0].length === 0) {
        if (nativeRe.lastIndex >= inputStr.length) break;
        nativeRe.lastIndex += 1;
      }
    }
    nativeRe.lastIndex = 0;
    return spans;
  }

  function executeShieldedSpans(nativeRe, meta, inputStr) {
    if (!sampleTarget) return matchSpans(nativeRe, meta, inputStr);
    const start = WIN.performance.now();
    try { return matchSpans(nativeRe, meta, inputStr); }
    finally {
      try { sampleTarget?.(WIN.performance.now() - start); } catch {}
    }
  }

  function matchSpans(nativeRe, meta, inputStr) {
    stats.totalCalls += 1;

    // 1. 已被熔断的毒正则 -> 0.001ms 直接放行原文本
    if (prefs.redosGuard && state.trippedMap.has(meta.patternKey)) {
      stats.trippedBlocks += 1;
      return [];
    }

    // 2. AST 必填字面量快筛 -> 未闭合标签/无关楼层 0.001ms 秒拒
    if (prefs.literalPrefilter && meta.requiredLiterals.length > 0) {
      if (!passesLiteralPrefilter(meta.requiredLiterals, inputStr, meta.ignoreCase)) {
        stats.prefilterSkips += 1;
        return [];
      }
    }

    // 3. 纯函数级匹配跨度 LRU 缓存（无匹配 & 巨型匹配双加速）
    const cacheKey = prefs.spanCache ? makeSpanCacheKey(meta.patternKey, inputStr) : "";
    if (prefs.spanCache) {
      const cached = getCachedSpans(cacheKey, inputStr);
      if (cached !== undefined) {
        if (cached.length === 0) stats.cacheHitsNoMatch += 1;
        else stats.cacheHitsMatched += 1;
        return cached;
      }
    }

    const isHazardous =
      prefs.redosGuard &&
      (meta.hazardous || state.runtimePromoted.has(meta.patternKey)) &&
      inputStr.length >= 24;

    if (isHazardous) {
      // 4A. 优先走 Rust `fancy-regex` WASM 同步步数熔断引擎（支持环视与反向引用！）
      if (state.wasmReady) {
        const wr = runWasmFindAll(meta.source, meta.flags, inputStr, meta.ast.namedGroups);
        if (wr.ok) {
          stats.wasmRuns += 1;
          if (prefs.spanCache) setCachedSpans(cacheKey, inputStr, wr.spans);
          return wr.spans;
        }
        if (wr.reason === "backtrack_limit") {
          stats.trippedBlocks += 1;
          tripCircuitBreaker(
            meta.patternKey,
            meta.source,
            meta.flags,
            "Rust WASM 步数熔断",
            `超过 ${prefs.wasmBacktrackLimit.toLocaleString()} 回溯步数上限，已在毫秒内硬刹车`
          );
          return [];
        }
      }

      // 4B. 无环视/反向引用的高危正则 -> 直接走内置纯 JS PikeVM 线性引擎（绝对免疫指数回溯！）
      if (!meta.pikeVm && meta.ast.vmSupported) {
        meta.pikeVm = compilePikeVM(meta.ast, meta.flags);
      }
      if (meta.pikeVm) {
        try {
          stats.pikeVmRuns += 1;
          const spans = runPikeVMAll(meta.pikeVm, inputStr);
          if (prefs.spanCache) setCachedSpans(cacheKey, inputStr, spans);
          return spans;
        } catch (err) {
          stats.trippedBlocks += 1;
          tripCircuitBreaker(
            meta.patternKey,
            meta.source,
            meta.flags,
            "PikeVM 预算熔断",
            `${String(err?.message || err)} · ${meta.hazardReasons.join(" / ")}`
          );
          return [];
        }
      }

      // 4C. 含环视/反向引用且未加载 WASM -> Web Worker 离屏隔离保护，绝不阻塞主线程！
      if (prefs.workerQuarantine) {
        const wKey = cacheKey || makeSpanCacheKey(meta.patternKey, inputStr);
        const wHit = state.workerResults.get(wKey);
        if (wHit) {
          if (wHit.ok) return wHit.spans;
          stats.trippedBlocks += 1;
          return [];
        }
        if (!state.workerPending.has(wKey)) {
          state.workerPending.add(wKey);
          stats.workerOffloads += 1;
          runInWorkerIsolated(meta.source, meta.flags, inputStr, 150, true).then((res) => {
            state.workerPending.delete(wKey);
            if (!prefs.enabled || state.cleaned || !prefs.redosGuard) return;
            if (res.timeout) {
              rememberWorkerResult(wKey, { ok: false, spans: [] });
              tripCircuitBreaker(
                meta.patternKey,
                meta.source,
                meta.flags,
                `Worker 隔离超时 (${res.budgetMs}ms 强杀)`,
                `高危回溯规则（含环视/反向引用）：${meta.hazardReasons.join(" / ")}`
              );
            } else if (res.ok) {
              rememberWorkerResult(wKey, { ok: true, spans: res.spans || [] });
              if (prefs.spanCache) setCachedSpans(wKey, inputStr, res.spans || []);
            }
          });
        }
        return [];
      }
    }

    // 5. 安全正则：全速 V8 原生 JIT 执行 + 慢调用自动晋升纳管
    const t0 = WIN.performance.now();
    const spans = collectNativeSpans(nativeRe, inputStr);
    const dur = WIN.performance.now() - t0;

    if (prefs.redosGuard && dur >= prefs.slowPromoteMs) {
      state.runtimePromoted.add(meta.patternKey);
      if (!meta.hazardReasons.includes(`实测慢调用(${Math.round(dur)}ms)`)) {
        meta.hazardReasons.push(`实测慢调用(${Math.round(dur)}ms)`);
      }
      if (meta.ast.vmSupported && !meta.pikeVm) {
        meta.pikeVm = compilePikeVM(meta.ast, meta.flags);
      }
      log(`发现慢正则 (${dur.toFixed(1)}ms)，已自动晋升为线性/熔断保护:`, meta.patternKey);
    }

    if (prefs.spanCache) setCachedSpans(cacheKey, inputStr, spans);
    return spans;
  }

  function wrapCompiledRegExp(re) {
    if (!re || !(re instanceof WIN.RegExp || re instanceof RegExp)) return re;
    if (re[SHIELD_TAG]) return re;

    const nativeClone = new WIN.RegExp(re.source, re.flags);
    const wrapped = new WIN.RegExp(re.source, re.flags);
    const meta = getCompiledMeta(nativeClone);

    Object.defineProperty(wrapped, SHIELD_TAG, { value: true });

    Object.defineProperty(wrapped, Symbol.replace, {
      configurable: true,
      writable: true,
      value: function (rawInput, replacer) {
        const str = String(rawInput ?? "");
        if (!prefs.enabled || state.cleaned) {
          nativeClone.lastIndex = this.lastIndex;
          const res = WIN.RegExp.prototype[Symbol.replace].call(nativeClone, str, replacer);
          this.lastIndex = nativeClone.lastIndex;
          return res;
        }
        if (meta.sticky) {
          nativeClone.lastIndex = this.lastIndex;
          const res = WIN.RegExp.prototype[Symbol.replace].call(nativeClone, str, replacer);
          this.lastIndex = nativeClone.lastIndex;
          return res;
        }
        const spans = executeShieldedSpans(nativeClone, meta, str);
        if (meta.global) this.lastIndex = 0;
        return applySpansReplace(str, spans, replacer);
      },
    });

    Object.defineProperty(wrapped, "test", {
      configurable: true,
      writable: true,
      value: function (rawInput) {
        const str = String(rawInput ?? "");
        if (!prefs.enabled || state.cleaned || meta.sticky || (meta.global && this.lastIndex > 0)) {
          nativeClone.lastIndex = this.lastIndex;
          const res = WIN.RegExp.prototype.test.call(nativeClone, str);
          this.lastIndex = nativeClone.lastIndex;
          return res;
        }
        const spans = executeShieldedSpans(nativeClone, meta, str);
        if (meta.global) this.lastIndex = spans.length > 0 ? spans[0].end : 0;
        return spans.length > 0;
      },
    });

    Object.defineProperty(wrapped, "exec", {
      configurable: true,
      writable: true,
      value: function (rawInput) {
        const str = String(rawInput ?? "");
        if (!prefs.enabled || state.cleaned || meta.sticky || (meta.global && this.lastIndex > 0)) {
          nativeClone.lastIndex = this.lastIndex;
          const res = WIN.RegExp.prototype.exec.call(nativeClone, str);
          this.lastIndex = nativeClone.lastIndex;
          return res;
        }
        const spans = executeShieldedSpans(nativeClone, meta, str);
        if (spans.length === 0) {
          if (meta.global) this.lastIndex = 0;
          return null;
        }
        const first = spans[0];
        if (meta.global) this.lastIndex = first.end;
        const arr = first.groups.slice();
        arr.index = first.start;
        arr.input = str;
        arr.groups = first.namedGroups;
        return arr;
      },
    });

    return wrapped;
  }

  /* ══════════════════════════════════════════════════════════════════
     § 6. 挂载 SillyTavern `extensions/regex/engine.js`
  ══════════════════════════════════════════════════════════════════ */

  function clearProviderInternalCaches(provider) {
    if (!provider || typeof provider !== "object") return;
    try {
      for (const k of Object.keys(provider)) {
        const v = provider[k];
        if (v && typeof v.clear === "function") {
          v.clear();
        }
      }
    } catch (_) {}
  }

  function resolveRegexEngineUrl() {
    try {
      const res = WIN.performance?.getEntriesByType?.("resource") || [];
      for (let i = 0; i < res.length; i++) {
        const u = String(res[i].name || "");
        if (/\/scripts\/extensions\/regex\/engine\.js(?:\?|$)/i.test(u)) return u;
      }
    } catch (_) {}
    return new URL("scripts/extensions/regex/engine.js", WIN.location.href).href;
  }

  async function hookSillyTavernRegexEngine(epoch) {
    try {
      const engine = state.engine || await import(resolveRegexEngineUrl());
      if (epoch !== hookEpoch || state.cleaned || (onTT() && !prefs.enabled && !scopedTransforms.size)) return false;
      state.engine = engine;
      const provider = engine?.RegexProvider?.instance || null;
      if (!provider) {
        state.hookMode = "仅管理层挂载（旧版酒馆无 RegexProvider 单例）";
        return false;
      }

      // 自动探测 RegexProvider 上负责编译/获取 RegExp 的方法（不写死单一版本，不做脆弱哈希校验）
      const candidates = ["get", "fromString", "getRegex", "compile", "parse"];
      let targetMethod = "";
      for (let i = 0; i < candidates.length; i++) {
        if (typeof provider[candidates[i]] === "function") {
          targetMethod = candidates[i];
          break;
        }
      }
      if (!targetMethod) {
        const proto = Object.getPrototypeOf(provider);
        const names = Object.getOwnPropertyNames(proto || {});
        for (let i = 0; i < names.length; i++) {
          const nm = names[i];
          if (nm === "constructor") continue;
          if (typeof provider[nm] === "function") {
            const src = Function.prototype.toString.call(provider[nm]);
            if (/regexFromString|new\s+RegExp|RegExp/i.test(src)) {
              targetMethod = nm;
              break;
            }
          }
        }
      }

      if (!targetMethod) {
        state.hookMode = "未找到 RegexProvider 获取方法（批量开关与排毒体检仍可用）";
        return false;
      }

      const origFn = provider[targetMethod];
      state.provider = provider;
      state.providerMethodName = targetMethod;
      state.origProviderMethod = origFn;

      clearProviderInternalCaches(provider);

      state.installedHook = provider[targetMethod] = function (...args) {
        const scoped = scopedTransforms.size && targetMethod === "get" && scopedTransforms.get(args[0]);
        if (scoped && !state.cleaned) return scoped;
        const re = origFn.apply(this, args);
        if (!prefs.enabled || state.cleaned) return re;
        return wrapCompiledRegExp(re);
      };

      state.ready = true;
      state.hookMode = `已接管 RegexProvider.instance.${targetMethod}()`;
      log("成功挂载 SillyTavern 正则引擎:", state.hookMode);
      return true;
    } catch (err) {
      state.hookMode = `挂载失败: ${String(err?.message || err).slice(0, 60)}`;
      log("挂载 regex/engine.js 失败", err);
      return false;
    }
  }

  function unhookSillyTavernRegexEngine() {
    if (state.provider && state.providerMethodName && state.origProviderMethod) {
      try {
        if (state.provider[state.providerMethodName] === state.installedHook) {
          state.provider[state.providerMethodName] = state.origProviderMethod;
          clearProviderInternalCaches(state.provider);
        }
      } catch (_) {}
    }
    state.ready = false;
    state.installedHook = null;
    state.provider = null;
    state.providerMethodName = "";
    state.origProviderMethod = null;
  }

  /* ══════════════════════════════════════════════════════════════════
     § 7. 批量合并开关防烧心 + 正则列表渲染隔离
     - 连续开关多条正则时 0ms 响应 UI，自动合并为 1 次保存 + 1 次 reloadCurrentChat()
  ══════════════════════════════════════════════════════════════════ */

  function syncListRenderOptStyle() {
    DOC.documentElement?.classList.toggle("ft-regex-list-opt", Boolean(prefs.enabled && prefs.listRenderOpt));
  }

  function updateRowToggleVisual(row, disabled) {
    if (!row) return;
    const chk = row.querySelector("input.disable_regex");
    if (chk) chk.checked = Boolean(disabled);
    const onIcon = row.querySelector(".regex-toggle-on");
    const offIcon = row.querySelector(".regex-toggle-off");
    if (onIcon) onIcon.classList.toggle("displayNone", Boolean(disabled));
    if (offIcon) offIcon.classList.toggle("displayNone", !disabled);
    if (onIcon && offIcon) {
      onIcon.style.display = disabled ? "none" : "";
      offIcon.style.display = disabled ? "" : "none";
    }
    row.classList.toggle("ft-regex-pending", true);
  }

  function hideBatchBar() {
    const bar = DOC.getElementById(BATCH_BAR_ID);
    if (bar) bar.style.display = "none";
    if (state.batchRaf !== null) {
      WIN.cancelAnimationFrame(state.batchRaf);
      state.batchRaf = null;
    }
  }

  function ensureBatchBar() {
    let bar = DOC.getElementById(BATCH_BAR_ID);
    if (bar) return bar;
    bar = DOC.createElement("div");
    bar.id = BATCH_BAR_ID;
    bar.innerHTML = `
      <span class="ft-batch-text">已暂存 0 项正则开关</span>
      <button type="button" class="ft-batch-btn primary ft-batch-apply">立即应用</button>
      <button type="button" class="ft-batch-btn ft-batch-cancel">撤销</button>
    `;
    DOC.body.appendChild(bar);
    bar.querySelector(".ft-batch-apply")?.addEventListener("click", () => {
      void flushPendingToggles();
    });
    bar.querySelector(".ft-batch-cancel")?.addEventListener("click", () => {
      cancelPendingToggles();
    });
    return bar;
  }

  function showBatchBarCountdown() {
    const bar = ensureBatchBar();
    bar.style.display = "flex";
    const textEl = bar.querySelector(".ft-batch-text");
    const tick = () => {
      if (state.pendingToggles.size === 0 || state.batchFlushing) {
        hideBatchBar();
        return;
      }
      const leftMs = Math.max(0, state.batchDeadline - WIN.performance.now());
      if (textEl) {
        textEl.textContent = `已暂存 ${state.pendingToggles.size} 项正则开关 · ${(leftMs / 1000).toFixed(1)}s 后合并刷新`;
      }
      if (leftMs > 0) {
        state.batchRaf = WIN.requestAnimationFrame(tick);
      }
    };
    if (state.batchRaf !== null) WIN.cancelAnimationFrame(state.batchRaf);
    state.batchRaf = WIN.requestAnimationFrame(tick);
  }

  function cancelPendingToggles() {
    if (state.batchTimer !== null) {
      WIN.clearTimeout(state.batchTimer);
      state.batchTimer = null;
    }
    for (const item of state.pendingToggles.values()) {
      updateRowToggleVisual(item.rowEl, item.origDisabled);
      item.rowEl?.classList.remove("ft-regex-pending");
    }
    state.pendingToggles.clear();
    hideBatchBar();
  }

  async function flushPendingToggles() {
    if (state.batchFlushing || state.pendingToggles.size === 0) return;
    if (state.batchTimer !== null) {
      WIN.clearTimeout(state.batchTimer);
      state.batchTimer = null;
    }
    state.batchFlushing = true;
    const count = state.pendingToggles.size;
    const byType = new Map();
    for (const item of state.pendingToggles.values()) {
      item.rowEl?.classList.remove("ft-regex-pending");
      if (!byType.has(item.type)) byType.set(item.type, []);
      byType.get(item.type).push(item);
    }
    state.pendingToggles.clear();
    hideBatchBar();

    try {
      const engine = state.engine;
      const ctx = getSTContext();
      if (engine?.getScriptsByType && engine?.saveScriptsByType) {
        let changedAny = false;
        for (const [type, list] of byType.entries()) {
          const rows = engine.getScriptsByType(type) || [];
          const nextRows = rows.map((r) => {
            const hit = list.find((x) => x.id === r.id);
            if (!hit) return r;
            if (Boolean(r.disabled) !== Boolean(hit.targetDisabled)) {
              changedAny = true;
              return { ...r, disabled: Boolean(hit.targetDisabled) };
            }
            return r;
          });
          await engine.saveScriptsByType(nextRows, type);
        }
        if (changedAny) {
          if (count > 1) stats.batchMergedClicks += count - 1;
          ctx?.saveSettingsDebounced?.();
          await ctx?.reloadCurrentChat?.();
          notifyChange();
        }
      }
    } catch (err) {
      log("批量应用正则开关失败", err);
      toast("error", "批量保存正则开关失败，请刷新页面重试");
    } finally {
      state.batchFlushing = false;
    }
  }

  function handleBatchToggleEvent(e) {
    if (!prefs.enabled || !prefs.batchToggle || !state.engine?.getScriptsByType) return;
    const t = e.target;
    if (!t || t.nodeType !== 1) return;

    const isChk = (e.type === "input" || e.type === "change") && t.matches?.("input.disable_regex");
    const icon = e.type === "click" ? t.closest?.(".regex-toggle-on, .regex-toggle-off") : null;
    if (!isChk && !icon) return;

    const row = (isChk ? t : icon).closest(".regex-script-label");
    const container = row?.closest("#saved_regex_scripts, #saved_scoped_scripts, #saved_preset_scripts");
    if (!row || !container || !row.id) return;

    const type = REGEX_CONTAINERS[container.id];
    if (type === undefined) return;

    const rows = state.engine.getScriptsByType(type) || [];
    const rule = rows.find((r) => r.id === row.id);
    if (!rule) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const key = `${type}:${rule.id}`;
    const existing = state.pendingToggles.get(key);
    const currentDisabled = existing ? existing.targetDisabled : Boolean(rule.disabled);
    let nextDisabled;
    if (isChk) {
      nextDisabled = Boolean(t.checked);
    } else if (icon.classList.contains("regex-toggle-on")) {
      nextDisabled = true;
    } else {
      nextDisabled = false;
    }
    if (nextDisabled === currentDisabled && existing) return;

    state.pendingToggles.set(key, {
      type,
      id: rule.id,
      origDisabled: existing ? existing.origDisabled : Boolean(rule.disabled),
      targetDisabled: nextDisabled,
      rowEl: row,
    });
    updateRowToggleVisual(row, nextDisabled);

    const delay = Math.max(400, Number(prefs.batchDelayMs) || 1200);
    state.batchDeadline = WIN.performance.now() + delay;
    if (state.batchTimer !== null) WIN.clearTimeout(state.batchTimer);
    state.batchTimer = WIN.setTimeout(() => {
      state.batchTimer = null;
      void flushPendingToggles();
    }, delay);
    showBatchBarCountdown();
  }

  /* ══════════════════════════════════════════════════════════════════
     § 8. 一键全库排毒体检（独立 Worker + 截断半截文本 + 毒样本压力探针）
  ══════════════════════════════════════════════════════════════════ */

  function collectTestSamples(customText) {
    const out = [];
    const custom = String(customText || "").trim();
    if (custom) {
      out.push(custom);
      if (custom.length > 60) {
        out.push(custom.slice(0, Math.floor(custom.length * 0.5)));
        out.push(custom.slice(0, Math.floor(custom.length * 0.75)));
      }
    } else {
      const ctx = getSTContext();
      const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
      const recent = chat.slice(-6).map((m) => m?.mes).filter((s) => typeof s === "string" && s.length > 0);
      for (const s of recent) {
        out.push(s);
        if (s.length > 80) {
          out.push(s.slice(0, Math.floor(s.length * 0.5)));
          out.push(s.slice(0, Math.floor(s.length * 0.75)));
        }
      }
    }
    // 附带一段经典半截/长空白回溯诱导探针
    out.push("<status>\n" + "a".repeat(260) + "  \n" + "测试状态栏内容".repeat(40) + "\n（模拟流式未闭合）");
    return Array.from(new Set(out)).filter(Boolean);
  }

  const diagnosticEvidence = new Map();
  function diagnosticKey(rule) {
    return JSON.stringify([rule.findRegex, rule.substituteRegex, !!rule.markdownOnly, !!rule.promptOnly,
      rule.minDepth ?? null, rule.maxDepth ?? null, !!rule.disabled]);
  }
  function rememberDiagnostic(rule, result) {
    const key = diagnosticKey(rule);
    diagnosticEvidence.delete(key);
    diagnosticEvidence.set(key, result);
    if (diagnosticEvidence.size > 512) diagnosticEvidence.delete(diagnosticEvidence.keys().next().value);
  }
  function getDiagnosticEvidence(rule) { return rule ? diagnosticEvidence.get(diagnosticKey(rule)) || null : null; }
  let radarDiagnosticRunning = false;
  async function measureRegexDiagnostics(rules, checkContext = () => {}) {
    if (state.cleaned || state.scanRunning || radarDiagnosticRunning) return;
    radarDiagnosticRunning = true;
    try {
      const samples = collectTestSamples("");
      const seen = new Set();
      for (const rule of rules) {
        checkContext();
        if (state.cleaned) break;
        if (!rule || rule.disabled) continue;
        const key = diagnosticKey(rule);
        if (seen.has(key)) continue;
        seen.add(key);
        const f = analyzeRegexDiagnostics(rule.findRegex);
        // Explicit Radar scan only: no new background work. Simple rules
        // still receive the ordinary + generic double-size sample.
        const result = await runRegexDiagnostic(f, rule, samples, runInWorkerIsolated, () => state.cleaned);
        checkContext();
        if (!state.cleaned) rememberDiagnostic(rule, result);
      }
    } finally {
      radarDiagnosticRunning = false;
      if (!state.workerBusy && !state.workerQueue.length) killWorker();
    }
  }

  async function runDetoxScan(customText, includeDisabled) {
    if (state.scanRunning || radarDiagnosticRunning) { toast("info", "已有正则压测正在进行"); return; }
    if (!state.engine && onTT()) {
      try { state.engine = await import(resolveRegexEngineUrl()); } catch {}
      if (state.cleaned || state.scanRunning || radarDiagnosticRunning) return;
    }
    if (!state.engine?.getScriptsByType || !state.engine?.SCRIPT_TYPES) {
      toast("error", "未连接到酒馆正则模块，无法读取规则清单");
      return;
    }

    state.scanRunning = true;
    state.scanAbort = new WIN.AbortController();
    state.scanResults = [];
    state.scanAllResults = [];
    state.scanMeta = { startedAt: new Date().toISOString(), completedAt: null, includeDisabled: !!includeDisabled, host: onTT() ? "TT" : "ST", total: 0, cancelled: false };
    state.scanSummary = "正在逐条扫描正则…";
    notifyChange();

    const samples = collectTestSamples(customText);
    const bindings = [];
    const scopeLabels = { 0: "全局", 1: "角色局部", 2: "预设自带" };
    for (const type of Object.values(state.engine.SCRIPT_TYPES)) {
      const rows = state.engine.getScriptsByType(type) || [];
      for (const rule of rows) {
        if (!rule || (!includeDisabled && rule.disabled)) continue;
        bindings.push({ type, scopeName: scopeLabels[type] || String(type), rule });
      }
    }

    let checked = 0;
    let dangerCount = 0;
    let slowCount = 0;
    const total = bindings.length;
    state.scanMeta.total = total;

    try {
      for (const b of bindings) {
        if (state.scanAbort.signal.aborted) break;
        checked += 1;
        state.scanSummary = `扫描中 ${checked}/${total}：${b.rule.scriptName || "未命名"}`;
        notifyChange();

        const { source, flags } = parseRuleRegexParts(b.rule.findRegex);
        const features = analyzeRegexDiagnostics(b.rule.findRegex);
        const assessed = await runRegexDiagnostic(features, b.rule, samples, runInWorkerIsolated,
          () => state.scanAbort.signal.aborted);
        if (state.scanAbort.signal.aborted) break;
        let ast = {}, lits = [];
        try { ast = parseRegexAST(source, flags); lits = extractRequiredLiterals(ast, flags.includes("i")); } catch (_) {}
        const item = {
          ...assessed,
          type: b.type,
          scopeName: b.scopeName,
          id: b.rule.id,
          name: b.rule.scriptName || "未命名正则",
          disabled: Boolean(b.rule.disabled),
          runOnEdit: Boolean(b.rule.runOnEdit),
          substituteRegex: b.rule.substituteRegex ?? 0,
          replaceLength: String(b.rule.replaceString || "").length,
          source, flags,
          hazardous: Boolean(assessed.redos),
          hasPrefilter: lits.length > 0,
          prefilterPreview: lits.slice(0, 2).map((c) => c.join("|")).join(" & "),
          vmProtected: ast.vmSupported,
          hasLookaroundOrBackref: ast.hasLookaround || ast.hasBackref,
        };
        rememberDiagnostic(b.rule, assessed);
        state.scanAllResults.push(item);
        if (item.timedOut) dangerCount++;
        if (item.riskLevel === "high" || item.riskLevel === "medium") slowCount++;
        if (item.riskLevel !== "none" || item.incomplete) state.scanResults.push(item);

      }

      state.scanResults.sort((a, b) => {
        if (a.timedOut !== b.timedOut) return a.timedOut ? -1 : 1;
        if (REGEX_RISK_RANK[b.riskLevel] !== REGEX_RISK_RANK[a.riskLevel]) return REGEX_RISK_RANK[b.riskLevel] - REGEX_RISK_RANK[a.riskLevel];
        if (b.scopeContext.exposureWeight !== a.scopeContext.exposureWeight) return b.scopeContext.exposureWeight - a.scopeContext.exposureWeight;
        if (b.worstMs !== a.worstMs) return b.worstMs - a.worstMs;
        return (b.hazardous ? 1 : 0) - (a.hazardous ? 1 : 0);
      });

      const infoCount = state.scanResults.filter(r => r.riskLevel === "info").length;
      state.scanSummary = `${state.scanAbort.signal.aborted ? "已取消" : "扫描完成"}：已记录 ${state.scanAllResults.length}/${total} 条 · Worker 超时 ${dangerCount} 条 · 高/中风险 ${slowCount} 条 · 低风险 ${state.scanResults.length - slowCount - infoCount} 条 · 仅供参考 ${infoCount} 条`;
    } finally {
      state.scanMeta.completedAt = new Date().toISOString();
      state.scanMeta.cancelled = !!state.scanAbort?.signal.aborted;
      state.scanRunning = false;
      state.scanAbort = null;
      if (!state.workerBusy && !state.workerQueue.length) killWorker();
      notifyChange();
    }
  }

  async function disableRuleById(type, ruleId) {
    if (!state.engine?.getScriptsByType || !state.engine?.saveScriptsByType) return false;
    const rows = state.engine.getScriptsByType(type) || [];
    let found = false;
    const next = rows.map((r) => {
      if (r.id === ruleId) {
        found = true;
        return { ...r, disabled: true };
      }
      return r;
    });
    if (!found) return false;
    await state.engine.saveScriptsByType(next, type);
    const ctx = getSTContext();
    ctx?.saveSettingsDebounced?.();
    await ctx?.reloadCurrentChat?.();
    // 同步更新列表状态
    for (const item of state.scanAllResults) {
      if (item.id === ruleId && item.type === type) item.disabled = true;
    }
    for (const tr of state.trippedMap.values()) {
      for (const rn of tr.ruleNames) {
        if (rn.id === ruleId && rn.type === type) rn.disabled = true;
      }
    }
    toast("success", "已停用该风险正则并刷新聊天");
    notifyChange();
    return true;
  }



  async function tryAutoLoadBundledWasm() {
    // 1. 优先尝试扩展目录内置的 wasm/st_regex_shield.wasm（放入文件刷新即自动生效！）
    try {
      const wasmUrl = new URL("../wasm/st_regex_shield.wasm", import.meta.url).href;
      const res = await WIN.fetch(wasmUrl, { cache: "no-cache" });
      if (res && res.ok) {
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength > 64) {
          const magic = new Uint8Array(buf, 0, 4);
          if (magic[0] === 0x00 && magic[1] === 0x61 && magic[2] === 0x73 && magic[3] === 0x6d) {
            await instantiateWasmBuffer(buf);
            state.wasmSource = "扩展目录 wasm/st_regex_shield.wasm";
            state.wasmStatus = `已自动加载扩展内置 WASM (${fmtBytes(buf.byteLength)} · 熔断上限 ${prefs.wasmBacktrackLimit.toLocaleString()})`;
            log("已自动加载扩展目录内置 Rust WASM 底座");
            notifyChange();
            return true;
          }
        }
      }
    } catch (_) {}

    // 2. 回退读取浏览器 IndexedDB 中持久化的 WASM
    try {
      const savedBuf = await loadWasmBytesFromDB();
      if (savedBuf && savedBuf.byteLength > 0) {
        await instantiateWasmBuffer(savedBuf);
        state.wasmSource = "IndexedDB 持久化";
        log("已从 IndexedDB 恢复 Rust WASM 底座");
        notifyChange();
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function boot() {
    if (state.booted) return;
    state.booted = true;
    state.cleaned = false;
    syncListRenderOptStyle();

    await syncEngine();
  }

  async function syncEngine() {
    const epoch = ++hookEpoch;
    if (onTT() && !prefs.enabled) {
      state.globalAbort?.abort();
      state.globalAbort = null;
      if (!scopedTransforms.size) {
        unhookSillyTavernRegexEngine();
        state.hookMode = "TT 原生优先，加速侠未接管";
      } else if (!state.ready) {
        // Only the explicitly enabled side-story seam; no WASM, global
        // listeners, or native regex shielding is enabled on TT.
        await hookSillyTavernRegexEngine(epoch);
      }
      notifyChange();
      return;
    }
    if (state.ready && state.globalAbort) return;
    state.globalAbort?.abort();
    state.globalAbort = new WIN.AbortController();
    const sig = { capture: true, signal: state.globalAbort.signal };
    DOC.addEventListener("click", handleBatchToggleEvent, sig);
    DOC.addEventListener("input", handleBatchToggleEvent, sig);
    DOC.addEventListener("change", handleBatchToggleEvent, sig);

    if (!state.wasmReady && !preparing) preparing = tryAutoLoadBundledWasm().finally(() => { preparing = null; });
    if (!state.ready) await hookSillyTavernRegexEngine(epoch);
    if (epoch === hookEpoch && !state.cleaned) notifyChange();
  }

  async function registerOwnedRegexTransforms(transforms) {
    if (state.cleaned || !transforms || !Object.keys(transforms).length) return null;
    const owned = [];
    for (const [pattern, fn] of Object.entries(transforms)) {
      // Only extension-owned named sentinels or generated native patterns with the exact marker suffix.
      if (!/^\/.{0,64000}(?:\(\?!\)freesia_turbo_sidestory_(?:display|prompt)_v[12])\/g(?:imu)?$/s.test(pattern) ||
          typeof fn !== "function" || scopedTransforms.has(pattern)) return null;
      owned.push([pattern, fn]);
    }
    for (const [pattern, fn] of owned) {
      const re = new WIN.RegExp("(?!)", "g");
      Object.defineProperty(re, Symbol.replace, {
        value: (raw, replacer) => {
          if (scopedTransforms.get(pattern) !== re || state.cleaned) return String(raw);
          return fn(String(raw));
        },
      });
      scopedTransforms.set(pattern, re);
    }
    let released = false;
    const dispose = () => {
      if (released) return;
      released = true;
      for (const [pattern] of owned) scopedTransforms.delete(pattern);
      if (!state.cleaned && onTT() && !prefs.enabled) void syncEngine();
    };
    await syncEngine();
    const live = () => !state.cleaned && state.ready && state.providerMethodName === "get" &&
      state.provider?.get === state.installedHook && owned.every(([p]) => scopedTransforms.has(p));
    if (!live() || typeof state.engine?.runRegexScript !== "function") {
      dispose(); return null;
    }
    return { engine: state.engine, live, dispose };
  }

  function destroy() {
    if (state.cleaned) return;
    state.cleaned = true;
    scopedTransforms.clear();
    diagnosticEvidence.clear();
    state.scanAbort?.abort();
    state.scanAllResults = [];
    state.scanResults = [];
    ++hookEpoch;
    sampleTarget = null;
    state.booted = false;
    cancelPendingToggles();
    unhookSillyTavernRegexEngine();
    killWorker();
    state.globalAbort?.abort();
    DOC.documentElement?.classList.remove("ft-regex-list-opt");
    DOC.getElementById(BATCH_BAR_ID)?.remove();
    state.compiledMeta.clear();
    state.spanCache.clear();
    state.workerResults.clear();
    state.workerResultBytes = 0;
  }

  function setEnabled(enabled) {
    prefs.enabled = Boolean(enabled);
    savePrefs();
    if (onTT() && state.booted) void syncEngine();
    else clearProviderInternalCaches(state.provider);
    if (!prefs.enabled) cancelPendingToggles();
    syncListRenderOptStyle();
    notifyChange();
  }

  function setPref(key, value) {
    if (!(key in DEFAULTS)) return;
    if (key === "enabled") { setEnabled(value); return; }
    prefs[key] = value;
    if (key === "spanCache" && !value) {
      state.spanCache.clear();
      state.spanCacheBytes = 0;
    }
    if (key === "batchToggle" && !value) cancelPendingToggles();
    if (key === "listRenderOpt") syncListRenderOptStyle();
    if (key === "wasmBacktrackLimit" && state.wasmReady) {
      state.wasmStatus = `已就绪 (${fmtBytes(state.wasmBytesLen)} · 熔断上限 ${Number(value).toLocaleString()})`;
    }
    savePrefs();
    notifyChange();
  }

  function clearCache() {
    state.spanCache.clear();
    state.spanCacheBytes = 0;
    state.workerResults.clear();
    state.workerResultBytes = 0;
    notifyChange();
  }

  function resetTrips() {
    state.trippedMap.clear();
    state.workerResults.clear();
    state.workerResultBytes = 0;
    state.spanCache.clear();
    state.spanCacheBytes = 0;
    notifyChange();
  }

  function untrip(patternKey) {
    state.trippedMap.delete(patternKey);
    notifyChange();
  }

  async function importWasmBuffer(buf) {
    await instantiateWasmBuffer(buf);
    await saveWasmBytesToDB(buf);
    state.wasmSource = "手动导入 (IndexedDB)";
    notifyChange();
  }

  async function removeWasm() {
    state.wasmInst = null;
    state.wasmReady = false;
    state.wasmBytesLen = 0;
    state.wasmSource = "";
    state.wasmStatus = "未加载（内置 PikeVM + Worker 自动托底）";
    try { await clearWasmBytesFromDB(); } catch (_) {}
    notifyChange();
  }

  function runSelfTest() {
    const bombSource = "^(a+)+$";
    const bombInput = "a".repeat(45) + "!";
    const t0 = WIN.performance.now();
    if (state.wasmReady) {
      const wr = runWasmFindAll(bombSource, "", bombInput, null);
      const dt = WIN.performance.now() - t0;
      return `🦀 Rust WASM 实测：耗时 ${dt.toFixed(2)}ms · 结果=${wr.ok ? "线性无匹配" : wr.reason}（0 卡顿！）`;
    }
    const ast = parseRegexAST(bombSource, "");
    const vm = compilePikeVM(ast, "");
    const spans = runPikeVMAll(vm, bombInput);
    const dt = WIN.performance.now() - t0;
    return `⚡ 内置 PikeVM 线性引擎实测：耗时 ${dt.toFixed(2)}ms · 匹配=${spans.length} 条（原生 V8 会直接冻死标签页！）`;
  }

  function snapshotStats() {
    return {
      ...stats,
      enabled: prefs.enabled,
      hooked: Boolean(state.ready && state.provider?.[state.providerMethodName] === state.installedHook),
      redosGuard: prefs.redosGuard,
      wasmReady: state.wasmReady,
      trippedCount: state.trippedMap.size,
      workerQueued: state.workerQueue.length,
      workerPending: state.workerPending.size,
      workerResults: state.workerResults.size,
      workerResultBytes: state.workerResultBytes,
      cacheBytes: state.spanCacheBytes,
      cacheEntries: state.spanCache.size,
      compiledCount: state.compiledMeta.size,
    };
  }

  return {
    boot,
    destroy,
    registerOwnedRegexTransforms,
    // Read-only native formatting seam; no provider hook or WASM on reader open.
    async getReaderRegexEngine(){try{return state.engine||await import(resolveRegexEngineUrl());}catch{return null;}},
    prefs,
    setEnabled,
    setPref,
    clearCache,
    resetTrips,
    untrip,
    runDetoxScan,
    measureRegexDiagnostics,
    getDiagnosticEvidence,
    getDetoxReport: () => ({ ...state.scanMeta, scanRunning: state.scanRunning, summary: state.scanSummary, results: state.scanAllResults.slice() }),
    stopDetoxScan: () => { state.scanAbort?.abort(); },
    disableRuleById,
    importWasmBuffer,
    removeWasm,
    runSelfTest,
    snapshotStats,
    observeTimings,
    getUiSnapshot: () => ({
      ready: state.ready,
      hookMode: state.hookMode,
      prefs: { ...prefs },
      stats: snapshotStats(),
      wasmStatus: state.wasmStatus,
      wasmReady: state.wasmReady,
      wasmSource: state.wasmSource,
      trippedList: Array.from(state.trippedMap.values()),
      scanRunning: state.scanRunning,
      scanSummary: state.scanSummary,
      scanResults: state.scanResults.slice(),
      scanHasReport: !!state.scanMeta,
    }),
    onChange: (fn) => {
      state.listeners.add(fn);
      return () => state.listeners.delete(fn);
    },
  };
}
