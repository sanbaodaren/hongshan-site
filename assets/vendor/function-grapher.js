/*
 * Function Grapher: a dependency-free, embeddable math graphing component.
 * The parser builds an AST and never evaluates input with eval or Function.
 */
(function initFunctionGrapher(global) {
  'use strict';

  const PRECEDENCE = Object.freeze({ additive: 10, multiplicative: 20, unary: 25, power: 30 });
  const DEFAULT_VIEW = Object.freeze({ xMin: -10, xMax: 10, yMin: -6, yMax: 6 });
  const FUNCTION_DEFS = Object.freeze({
    sin: { count: [1], evaluate: Math.sin },
    cos: { count: [1], evaluate: Math.cos },
    tan: { count: [1], evaluate: Math.tan },
    asin: { count: [1], evaluate: Math.asin },
    acos: { count: [1], evaluate: Math.acos },
    atan: { count: [1], evaluate: Math.atan },
    sinh: { count: [1], evaluate: Math.sinh },
    cosh: { count: [1], evaluate: Math.cosh },
    tanh: { count: [1], evaluate: Math.tanh },
    sec: { count: [1], evaluate: (x) => 1 / Math.cos(x) },
    csc: { count: [1], evaluate: (x) => 1 / Math.sin(x) },
    cot: { count: [1], evaluate: (x) => 1 / Math.tan(x) },
    sqrt: { count: [1], evaluate: Math.sqrt },
    cbrt: { count: [1], evaluate: Math.cbrt },
    abs: { count: [1], evaluate: Math.abs },
    exp: { count: [1], evaluate: Math.exp },
    ln: { count: [1], evaluate: Math.log },
    log: {
      count: [1, 2],
      evaluate: (x, base = 10) => Math.log(x) / Math.log(base),
    },
    log10: { count: [1], evaluate: Math.log10 },
    log2: { count: [1], evaluate: Math.log2 },
    pow: { count: [2], evaluate: (x, power) => Math.pow(x, power) },
    root: { count: [2], evaluate: (x, degree) => Math.pow(x, 1 / degree) },
    floor: { count: [1], evaluate: Math.floor },
    ceil: { count: [1], evaluate: Math.ceil },
    round: { count: [1], evaluate: Math.round },
    sign: { count: [1], evaluate: Math.sign },
    min: { count: [2], evaluate: Math.min },
    max: { count: [2], evaluate: Math.max },
  });

  class ExpressionError extends Error {
    constructor(message, position = 0, length = 1) {
      super(message);
      this.name = 'ExpressionError';
      this.position = position;
      this.length = length;
    }
  }

  class Tokenizer {
    constructor(source) {
      this.source = source;
      this.index = 0;
    }

    tokenize() {
      const tokens = [];
      while (this.index < this.source.length) {
        const character = this.source[this.index];
        if (/\s/.test(character)) {
          this.index += 1;
          continue;
        }
        if (/[0-9.]/.test(character)) {
          tokens.push(this.readNumber());
          continue;
        }
        if (/[A-Za-z_π]/.test(character)) {
          tokens.push(this.readIdentifier());
          continue;
        }
        tokens.push(this.readSymbol());
      }
      tokens.push({ type: 'eof', value: '', position: this.source.length, length: 0 });
      return tokens;
    }

    readNumber() {
      const start = this.index;
      let digitsBefore = 0;
      let digitsAfter = 0;
      while (/[0-9]/.test(this.source[this.index] || '')) {
        this.index += 1;
        digitsBefore += 1;
      }
      if (this.source[this.index] === '.') {
        this.index += 1;
        while (/[0-9]/.test(this.source[this.index] || '')) {
          this.index += 1;
          digitsAfter += 1;
        }
      }
      if (digitsBefore + digitsAfter === 0) {
        throw new ExpressionError('小数点前后至少需要一个数字', start);
      }
      if (/[eE]/.test(this.source[this.index] || '')) {
        const exponentStart = this.index;
        let cursor = this.index + 1;
        if (/[+-]/.test(this.source[cursor] || '')) {
          cursor += 1;
        }
        const digitStart = cursor;
        while (/[0-9]/.test(this.source[cursor] || '')) {
          cursor += 1;
        }
        if (cursor > digitStart) {
          this.index = cursor;
        } else {
          this.index = exponentStart;
        }
      }
      const raw = this.source.slice(start, this.index);
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new ExpressionError('数字字面量超出可计算范围', start, raw.length);
      }
      return { type: 'number', value, raw, position: start, length: raw.length };
    }

    readIdentifier() {
      const start = this.index;
      if (this.source[this.index] === 'π') {
        this.index += 1;
        return { type: 'identifier', value: 'pi', position: start, length: 1 };
      }
      this.index += 1;
      while (/[A-Za-z0-9_]/.test(this.source[this.index] || '')) {
        this.index += 1;
      }
      const value = this.source.slice(start, this.index).toLowerCase();
      return { type: 'identifier', value, position: start, length: this.index - start };
    }

    readSymbol() {
      const start = this.index;
      const character = this.source[this.index];
      this.index += 1;
      const symbols = {
        '(': 'lparen',
        ')': 'rparen',
        ',': 'comma',
        '|': 'pipe',
      };
      if (symbols[character]) {
        return { type: symbols[character], value: character, position: start, length: 1 };
      }
      const normalized = { '−': '-', '–': '-', '×': '*', '⋅': '*', '·': '*', '÷': '/' }[character] || character;
      if (['+', '-', '*', '/', '^'].includes(normalized)) {
        return { type: 'operator', value: normalized, position: start, length: 1 };
      }
      if (character === '√') {
        return { type: 'identifier', value: 'sqrt', position: start, length: 1 };
      }
      throw new ExpressionError(`无法识别字符“${character}”`, start);
    }
  }

  class ExpressionParser {
    constructor(parameterNames = []) {
      this.parameterNames = new Set(parameterNames);
    }

    parse(expression) {
      const source = String(expression ?? '');
      if (!source.trim()) {
        throw new ExpressionError('请输入函数表达式', 0, 0);
      }
      const prefix = /^(\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*)/i.exec(source);
      const normalized = prefix ? ' '.repeat(prefix[1].length) + source.slice(prefix[1].length) : source;
      this.tokens = new Tokenizer(normalized).tokenize();
      this.index = 0;
      this.pipeDepth = 0;
      const ast = this.parseExpression(0);
      const remaining = this.peek();
      if (remaining.type !== 'eof') {
        throw new ExpressionError(this.unexpectedMessage(remaining), remaining.position, remaining.length);
      }
      return ast;
    }

    peek() {
      return this.tokens[this.index];
    }

    consume() {
      const token = this.tokens[this.index];
      this.index += 1;
      return token;
    }

    parseExpression(minimumPrecedence) {
      let left;
      const token = this.peek();
      if (token.type === 'operator' && ['+', '-'].includes(token.value)) {
        this.consume();
        left = {
          type: 'unary',
          operator: token.value,
          argument: this.parseExpression(PRECEDENCE.unary),
        };
      } else {
        left = this.parsePrimary();
      }

      while (true) {
        const next = this.peek();
        const isBinary = next.type === 'operator' && ['+', '-', '*', '/', '^'].includes(next.value);
        const previousToken = this.tokens[this.index - 1];
        const isNumberJuxtaposition = next.type === 'number' && previousToken && previousToken.type === 'number';
        const isImplicit = this.canStartPrimary(next)
          && !(next.type === 'pipe' && this.pipeDepth > 0)
          && !isNumberJuxtaposition;
        if (!isBinary && !isImplicit) {
          break;
        }
        const operator = isBinary ? next.value : '*';
        const precedence = operator === '^'
          ? PRECEDENCE.power
          : ['*', '/'].includes(operator)
            ? PRECEDENCE.multiplicative
            : PRECEDENCE.additive;
        if (precedence < minimumPrecedence) {
          break;
        }
        if (isBinary) {
          this.consume();
        }
        const right = this.parseExpression(operator === '^' ? precedence : precedence + 1);
        left = { type: 'binary', operator, left, right };
      }
      return left;
    }

    canStartPrimary(token) {
      return ['number', 'identifier', 'lparen', 'pipe'].includes(token.type);
    }

    parsePrimary() {
      const token = this.peek();
      if (token.type === 'number') {
        this.consume();
        return { type: 'number', value: token.value };
      }
      if (token.type === 'identifier') {
        return this.parseIdentifier();
      }
      if (token.type === 'lparen') {
        this.consume();
        const value = this.parseExpression(0);
        this.expect('rparen', '缺少右括号 )');
        return value;
      }
      if (token.type === 'pipe') {
        this.consume();
        this.pipeDepth += 1;
        const argument = this.parseExpression(0);
        this.expect('pipe', '绝对值表达式缺少右侧 |');
        this.pipeDepth -= 1;
        return { type: 'call', name: 'abs', arguments: [argument] };
      }
      throw new ExpressionError(this.unexpectedMessage(token), token.position, token.length);
    }

    parseIdentifier() {
      const token = this.consume();
      if (token.value === 'x') {
        return { type: 'variable', name: 'x' };
      }
      if (token.value === 'pi') {
        return { type: 'number', value: Math.PI };
      }
      if (token.value === 'e') {
        return { type: 'number', value: Math.E };
      }
      if (this.parameterNames.has(token.value)) {
        return { type: 'parameter', name: token.value };
      }
      const definition = FUNCTION_DEFS[token.value];
      if (!definition) {
        throw new ExpressionError(`未知的变量或函数“${token.value}”，自变量请使用 x，其他变量需先定义为参数`, token.position, token.length);
      }
      if (this.peek().type !== 'lparen') {
        throw new ExpressionError(`函数 ${token.value} 后需要括号，例如 ${token.value}(x)`, token.position, token.length);
      }
      this.consume();
      const args = [];
      if (this.peek().type !== 'rparen') {
        args.push(this.parseExpression(0));
        while (this.peek().type === 'comma') {
          this.consume();
          args.push(this.parseExpression(0));
        }
      }
      this.expect('rparen', `函数 ${token.value} 缺少右括号 )`);
      if (!definition.count.includes(args.length)) {
        const expected = definition.count.length === 1
          ? `${definition.count[0]} 个`
          : `${definition.count[0]} 或 ${definition.count[1]} 个`;
        throw new ExpressionError(`${token.value} 需要 ${expected}参数，当前为 ${args.length} 个`, token.position, token.length);
      }
      return { type: 'call', name: token.value, arguments: args };
    }

    expect(type, message) {
      if (this.peek().type !== type) {
        const token = this.peek();
        throw new ExpressionError(message, token.position, token.length);
      }
      return this.consume();
    }

    unexpectedMessage(token) {
      if (token.type === 'eof') {
        return '表达式似乎还没有输入完整';
      }
      if (token.type === 'rparen') {
        return '这里有多余的右括号 )';
      }
      return `位置 ${token.position + 1} 附近存在无法解析的内容`;
    }
  }

  function compileNode(node) {
    if (node.type === 'number') {
      return () => node.value;
    }
    if (node.type === 'variable') {
      return (x) => x;
    }
    if (node.type === 'parameter') {
      return (x, parameters) => parameters[node.name];
    }
    if (node.type === 'unary') {
      const argument = compileNode(node.argument);
      return node.operator === '-'
        ? (x, parameters) => -argument(x, parameters)
        : (x, parameters) => argument(x, parameters);
    }
    if (node.type === 'binary') {
      const left = compileNode(node.left);
      const right = compileNode(node.right);
      const operations = {
        '+': (a, b) => a + b,
        '-': (a, b) => a - b,
        '*': (a, b) => a * b,
        '/': (a, b) => a / b,
        '^': (a, b) => Math.pow(a, b),
      };
      return (x, parameters) => operations[node.operator](left(x, parameters), right(x, parameters));
    }
    const args = node.arguments.map(compileNode);
    const definition = FUNCTION_DEFS[node.name];
    return (x, parameters) => definition.evaluate(...args.map((argument) => argument(x, parameters)));
  }

  function parseExpression(expression, parameterNames = []) {
    return new ExpressionParser(parameterNames).parse(expression);
  }

  function compileExpression(expression, parameterValues = {}) {
    const source = String(expression ?? '');
    const names = Object.keys(parameterValues);
    const ast = parseExpression(source, names);
    const compiled = compileNode(ast);
    const evaluate = (x, overrides = parameterValues) => compiled(x, overrides);
    Object.defineProperties(evaluate, {
      ast: { value: ast },
      source: { value: source },
      parameters: { value: parameterValues },
    });
    return evaluate;
  }

  /* ================================================================== *
   * 函数变换（Transformation）
   * ------------------------------------------------------------------
   * 两种变换类型统一成同一个点仿射模型：
   *     x′ = m11·x + m12·y + tx
   *     y′ = m21·x + m22·y + ty
   * 「描述变换」是这个矩阵的可读参数化（平移 / 伸缩 / 翻转）；
   * 「矩阵变换」直接编辑 2×3 增广矩阵，可表达旋转、剪切、投影。
   * 含剪切/旋转时结果一般不再是 y=g(x)，因此按参数曲线绘制。
   * ================================================================== */

  const IDENTITY_MATRIX = Object.freeze({ m11: 1, m12: 0, tx: 0, m21: 0, m22: 1, ty: 0 });
  const IDENTITY_DESCRIBE = Object.freeze({ h: 0, k: 0, sx: 1, sy: 1, reflectX: false, reflectY: false });
  const MATRIX_KEYS = Object.freeze(['m11', 'm12', 'tx', 'm21', 'm22', 'ty']);

  function formatNumber(value) {
    if (!Number.isFinite(value)) return String(value);
    const rounded = Number(value.toFixed(4));
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }

  function normalizeDescribe(source = {}) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      throw new TypeError('描述变换配置必须是对象');
    }
    const read = (key, fallback) => {
      const raw = source[key];
      if (raw === undefined || raw === null || raw === '') return fallback;
      const number = Number(raw);
      if (!Number.isFinite(number)) throw new TypeError(`描述变换的“${key}”必须是有限数字`);
      return number;
    };
    return {
      h: read('h', 0),
      k: read('k', 0),
      sx: read('sx', 1),
      sy: read('sy', 1),
      reflectX: Boolean(source.reflectX),
      reflectY: Boolean(source.reflectY),
    };
  }

  function normalizeMatrix(source) {
    let data = source;
    if (Array.isArray(source)) {
      if (source.length !== 6) {
        throw new TypeError('矩阵数组必须是 6 个数字：[m11, m12, tx, m21, m22, ty]');
      }
      data = { m11: source[0], m12: source[1], tx: source[2], m21: source[3], m22: source[4], ty: source[5] };
    }
    if (!data || typeof data !== 'object') {
      throw new TypeError('矩阵变换配置必须是对象或 6 个数字的数组');
    }
    const result = {};
    for (const key of MATRIX_KEYS) {
      const fallback = key === 'm11' || key === 'm22' ? 1 : 0;
      const raw = data[key] === undefined || data[key] === null || data[key] === '' ? fallback : data[key];
      const number = Number(raw);
      if (!Number.isFinite(number)) throw new TypeError(`矩阵元素“${key}”必须是有限数字`);
      result[key] = number;
    }
    return result;
  }

  function describeToMatrix(state) {
    const signX = state.reflectY ? -1 : 1; // 关于 y 轴对称 → x′ = -x
    const signY = state.reflectX ? -1 : 1; // 关于 x 轴对称 → y′ = -y
    return {
      m11: signX * state.sx,
      m12: 0,
      tx: state.h,
      m21: 0,
      m22: signY * state.sy,
      ty: state.k,
    };
  }

  function isIdentityMatrix(matrix) {
    return MATRIX_KEYS.every((key) => Math.abs(matrix[key] - IDENTITY_MATRIX[key]) < 1e-12);
  }

  function transformPoint(x, y, matrix) {
    return {
      x: matrix.m11 * x + matrix.m12 * y + matrix.tx,
      y: matrix.m21 * x + matrix.m22 * y + matrix.ty,
    };
  }

  function determinant(matrix) {
    return matrix.m11 * matrix.m22 - matrix.m12 * matrix.m21;
  }

  function rotationMatrix(degrees) {
    const radians = (Number(degrees) || 0) * Math.PI / 180;
    return {
      m11: Math.cos(radians), m12: -Math.sin(radians), tx: 0,
      m21: Math.sin(radians), m22: Math.cos(radians), ty: 0,
    };
  }

  const MATRIX_PRESETS = Object.freeze({
    identity: [1, 0, 0, 0, 1, 0],
    reflectX: [1, 0, 0, 0, -1, 0],
    reflectY: [-1, 0, 0, 0, 1, 0],
    origin: [-1, 0, 0, 0, -1, 0],
    diagonal: [0, 1, 0, 1, 0, 0],
    rotate90: [0, -1, 0, 1, 0, 0],
    shearX: [1, 1, 0, 0, 1, 0],
    shearY: [1, 0, 0, 1, 1, 0],
    projectX: [1, 0, 0, 0, 0, 0],
    scale2: [2, 0, 0, 0, 2, 0],
  });

  function parseAmount(text) {
    const value = String(text).trim();
    if (/^[-+]?\d+(?:\.\d+)?$/.test(value)) return Number(value);
    const fraction = value.match(/^([-+]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (fraction && Number(fraction[2]) !== 0) return Number(fraction[1]) / Number(fraction[2]);
    return NaN;
  }

  const AMOUNT = '([-+]?[0-9.]+(?:\\s*\\/\\s*[0-9.]+)?)';
  const DESCRIPTION_HINT = '可用写法：向左/右平移 n、向上/下平移 n、横向/纵向拉伸 n 倍、横向/纵向压缩 n 倍、关于 x 轴翻转、关于 y 轴翻转、关于原点对称、平移 (h, k)、缩放 (sx, sy)、恒等；多条用逗号或「再」连接。';
  const DESCRIPTION_RULES = [
    { pattern: new RegExp(`^(?:沿\\s*)?(?:x\\s*轴\\s*)?(向左|向右)\\s*平移\\s*${AMOUNT}`), apply(match, state) {
      const amount = parseAmount(match[2]);
      if (!Number.isFinite(amount)) throw new SyntaxError('平移量不是有效数字');
      state.h += match[1] === '向右' ? amount : -amount;
    } },
    { pattern: new RegExp(`^(?:沿\\s*)?(?:y\\s*轴\\s*)?(向上|向下)\\s*平移\\s*${AMOUNT}`), apply(match, state) {
      const amount = parseAmount(match[2]);
      if (!Number.isFinite(amount)) throw new SyntaxError('平移量不是有效数字');
      state.k += match[1] === '向上' ? amount : -amount;
    } },
    { pattern: new RegExp(`^平移\\s*\\(\\s*${AMOUNT}\\s*[,，]\\s*${AMOUNT}\\s*\\)`), apply(match, state) {
      state.h += parseAmount(match[1]);
      state.k += parseAmount(match[2]);
    } },
    { pattern: new RegExp(`^(?:水平|横向|左右|x\\s*轴方向)\\s*(?:方向)?\\s*(拉伸|压缩|伸缩|缩放)\\s*(为原来的|变为|缩小到|放大到)?\\s*${AMOUNT}\\s*倍?`), apply(match, state) {
      const amount = parseAmount(match[3]);
      if (!Number.isFinite(amount)) throw new SyntaxError('伸缩倍数不是有效数字');
      const direct = Boolean(match[2]) || match[1] === '伸缩' || match[1] === '缩放';
      state.sx *= (direct || match[1] === '拉伸') ? amount : 1 / amount;
    } },
    { pattern: new RegExp(`^(?:垂直|纵向|上下|y\\s*轴方向)\\s*(?:方向)?\\s*(拉伸|压缩|伸缩|缩放)\\s*(为原来的|变为|缩小到|放大到)?\\s*${AMOUNT}\\s*倍?`), apply(match, state) {
      const amount = parseAmount(match[3]);
      if (!Number.isFinite(amount)) throw new SyntaxError('伸缩倍数不是有效数字');
      const direct = Boolean(match[2]) || match[1] === '伸缩' || match[1] === '缩放';
      state.sy *= (direct || match[1] === '拉伸') ? amount : 1 / amount;
    } },
    { pattern: new RegExp(`^缩放\\s*\\(\\s*${AMOUNT}\\s*[,，]\\s*${AMOUNT}\\s*\\)`), apply(match, state) {
      state.sx *= parseAmount(match[1]);
      state.sy *= parseAmount(match[2]);
    } },
    { pattern: /^关于原点(?:做)?(?:中心)?(?:对称|翻转|反射)/, apply(match, state) {
      state.reflectX = true;
      state.reflectY = true;
    } },
    { pattern: /^(?:关于|沿|绕)\s*x\s*轴\s*(?:做)?\s*(?:对称|翻转|反射|镜像)/, apply(match, state) {
      state.reflectX = true;
    } },
    { pattern: /^(?:关于|沿|绕)\s*y\s*轴\s*(?:做)?\s*(?:对称|翻转|反射|镜像)/, apply(match, state) {
      state.reflectY = true;
    } },
    { pattern: /^关于\s*y\s*=\s*x/, apply() {
      throw new SyntaxError('关于 y=x 的对称含 x/y 互换，请在「矩阵变换」中使用预设「关于 y=x」');
    } },
    { pattern: /^(?:绕原点)?\s*(?:旋转|转动)/, apply() {
      throw new SyntaxError('旋转变换请在「矩阵变换」中使用旋转滑块或「旋转 90°」预设');
    } },
  ];

  function parseTransformDescription(text) {
    const source = String(text ?? '').trim()
      .replace(/（/g, '(').replace(/）/g, ')').replace(/，/g, ',');
    if (!source) throw new SyntaxError('请输入变换描述');
    const state = { ...IDENTITY_DESCRIBE };
    if (/^(恒等|不变|无变换|重置|identity)$/i.test(source)) return state;
    // 先按不在括号内的分隔符切开，避免把「平移 (2, -1)」拆成两段。
    const groups = [];
    let buffer = '';
    let depth = 0;
    for (const char of source) {
      if (char === '(') { depth += 1; buffer += char; continue; }
      if (char === ')') { depth = Math.max(0, depth - 1); buffer += char; continue; }
      if (depth === 0 && /[,、;；]/.test(char)) {
        if (buffer.trim()) groups.push(buffer.trim());
        buffer = '';
        continue;
      }
      buffer += char;
    }
    if (buffer.trim()) groups.push(buffer.trim());
    const clauses = groups
      .flatMap((group) => group.split(/\s*(?:再|然后|接着|并且|以及|并|且)\s*/))
      .map((item) => item.trim())
      .filter(Boolean);
    for (const clause of clauses) {
      const rule = DESCRIPTION_RULES.find((item) => item.pattern.test(clause));
      if (!rule) {
        throw new SyntaxError(`无法识别的变换描述：“${clause}”。${DESCRIPTION_HINT}`);
      }
      rule.apply(clause.match(rule.pattern), state);
    }
    if (![state.h, state.k, state.sx, state.sy].every(Number.isFinite) || state.sx === 0 || state.sy === 0) {
      throw new SyntaxError('变换参数无效：伸缩倍数不能为 0');
    }
    return state;
  }

  function describeToText(state) {
    const parts = [];
    const horizontal = [];
    const vertical = [];
    if (state.reflectY) horizontal.push('关于 y 轴翻转');
    if (Math.abs(state.sx - 1) > 1e-9) {
      horizontal.push(Math.abs(state.sx) > 1
        ? `横向拉伸 ${formatNumber(Math.abs(state.sx))} 倍`
        : `横向压缩为 ${formatNumber(Math.abs(state.sx))} 倍`);
    }
    if (state.reflectX) vertical.push('关于 x 轴翻转');
    if (Math.abs(state.sy - 1) > 1e-9) {
      vertical.push(Math.abs(state.sy) > 1
        ? `纵向拉伸 ${formatNumber(Math.abs(state.sy))} 倍`
        : `纵向压缩为 ${formatNumber(Math.abs(state.sy))} 倍`);
    }
    if (horizontal.length) parts.push(horizontal.join('、'));
    if (vertical.length) parts.push(vertical.join('、'));
    if (Math.abs(state.h) > 1e-9) parts.push(state.h > 0 ? `向右平移 ${formatNumber(state.h)}` : `向左平移 ${formatNumber(-state.h)}`);
    if (Math.abs(state.k) > 1e-9) parts.push(state.k > 0 ? `向上平移 ${formatNumber(state.k)}` : `向下平移 ${formatNumber(-state.k)}`);
    return parts.length ? `${parts.join('，')}。` : '恒等变换，图像保持不变。';
  }

  function describeToFormula(state) {
    const matrix = describeToMatrix(state);
    if (Math.abs(matrix.m11) < 1e-12) {
      return `x′ 恒为 ${formatNumber(matrix.tx)}，图像被压缩成一条竖直线，不再是 y = g(x) 形式。`;
    }
    let inner = 'x';
    if (Math.abs(matrix.tx) > 1e-12) {
      inner = matrix.tx > 0
        ? `x − ${formatNumber(matrix.tx)}`
        : `x + ${formatNumber(-matrix.tx)}`;
    }
    if (Math.abs(matrix.m11 - 1) > 1e-12) inner = `(${inner}) / (${formatNumber(matrix.m11)})`;
    let outer = `f(${inner})`;
    if (Math.abs(matrix.m22 + 1) < 1e-12) outer = `−${outer}`;
    else if (Math.abs(matrix.m22 - 1) > 1e-12) outer = `${formatNumber(matrix.m22)}·${outer}`;
    let result = `g(x) = ${outer}`;
    if (Math.abs(matrix.ty) > 1e-12) {
      result += matrix.ty > 0 ? ` + ${formatNumber(matrix.ty)}` : ` − ${formatNumber(-matrix.ty)}`;
    }
    return result;
  }

  function matrixToText(matrix) {
    return `[ ${MATRIX_KEYS.slice(0, 3).map((key) => formatNumber(matrix[key])).join('  ')} ; ${MATRIX_KEYS.slice(3).map((key) => formatNumber(matrix[key])).join('  ')} ]`;
  }

  const BaseElement = global.HTMLElement || class {};
  const COMPONENT_TEMPLATE = `
    <style>
      :host {
        --graph-font: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        --graph-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
        --graph-surface: oklch(99.5% 0.003 250);
        --graph-panel: oklch(97.8% 0.007 250);
        --graph-border: oklch(89% 0.015 250);
        --graph-text: oklch(24% 0.025 255);
        --graph-muted: oklch(52% 0.02 255);
        --graph-accent: oklch(56% 0.19 255);
        --graph-accent-soft: oklch(95% 0.035 255);
        --graph-error: oklch(52% 0.19 25);
        --graph-error-soft: oklch(96% 0.035 25);
        --graph-success: oklch(48% 0.12 155);
        --graph-original: oklch(66% 0.035 255);
        --graph-grid: oklch(91.5% 0.012 250);
        --graph-axis: oklch(60% 0.02 255);
        --graph-canvas: oklch(100% 0 0);
        --graph-focus: oklch(62% 0.17 255);
        display: block;
        width: 100%;
        max-width: 100%;
        color: var(--graph-text);
        font-family: var(--graph-font);
      }
      * { box-sizing: border-box; }
      button, input { font: inherit; }
      button { -webkit-tap-highlight-color: transparent; }
      .shell {
        overflow: hidden;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-surface);
        box-shadow: 0 0.75rem 2rem color-mix(in oklch, var(--graph-text) 8%, transparent);
      }
      .editor { padding: 1.25rem; }
      .editor-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        margin-bottom: 0.75rem;
      }
      label { font-size: 0.875rem; font-weight: 650; }
      .status {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        color: var(--graph-muted);
        font-size: 0.75rem;
        white-space: nowrap;
      }
      .status::before {
        width: 0.45rem;
        height: 0.45rem;
        border-radius: 0;
        background: var(--graph-muted);
        content: "";
      }
      .status[data-state="valid"] { color: var(--graph-success); }
      .status[data-state="valid"]::before { background: var(--graph-success); }
      .status[data-state="error"] { color: var(--graph-error); }
      .status[data-state="error"]::before { background: var(--graph-error); }
      .input-row {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        align-items: center;
        overflow: hidden;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        transition: border-color 140ms, box-shadow 140ms;
      }
      .input-row:focus-within {
        border-color: var(--graph-focus);
        box-shadow: 0 0 0 3px var(--graph-accent-soft);
      }
      .input-row[aria-invalid="true"] { border-color: var(--graph-error); }
      .prefix {
        padding: 0 0.9rem 0 1rem;
        color: var(--graph-accent);
        font-family: var(--graph-mono);
        font-size: 1rem;
        font-weight: 700;
      }
      #expression {
        width: 100%;
        min-width: 0;
        height: 3rem;
        border: 0;
        outline: 0;
        background: transparent;
        color: var(--graph-text);
        font-family: var(--graph-mono);
        font-size: 1rem;
      }
      #expression::placeholder { color: var(--graph-muted); opacity: 0.72; }
      .shortcuts {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin-top: 0.75rem;
      }
      .shortcut, .tool {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 2.75rem;
        min-height: 2.75rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-text);
        cursor: pointer;
        transition: background-color 140ms, border-color 140ms, transform 140ms;
      }
      .shortcut {
        padding: 0.5rem 0.7rem;
        font-family: var(--graph-mono);
        font-size: 0.8125rem;
      }
      .shortcut:hover, .tool:hover { border-color: var(--graph-accent); background: var(--graph-accent-soft); }
      .shortcut:active, .tool:active { transform: scale(0.96); }
      .shortcut:focus-visible, .tool:focus-visible, canvas:focus-visible,
      .parameters input:focus-visible, .parameters button:focus-visible, .parameters summary:focus-visible,
      .transforms input:focus-visible, .transforms button:focus-visible, .transforms summary:focus-visible {
        outline: 3px solid var(--graph-focus);
        outline-offset: 2px;
      }
      .editor-panels {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(21rem, 1fr));
        gap: 0.85rem;
        margin-top: 0.85rem;
        align-items: start;
      }
      .editor-panels > .parameters, .editor-panels > .transforms { margin-top: 0; }
      .parameters {
        margin-top: 0.85rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-panel);
      }
      .parameters summary {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        min-height: 2.85rem;
        padding: 0.65rem 0.85rem;
        border-radius: 0;
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
        list-style: none;
      }
      .parameters summary::-webkit-details-marker { display: none; }
      .parameters summary::after {
        content: "+";
        order: 3;
        color: var(--graph-muted);
        font-family: var(--graph-mono);
        font-size: 1rem;
      }
      .parameters[open] summary::after { content: "−"; }
      .parameter-summary { margin-left: auto; color: var(--graph-muted); font-size: 0.7rem; font-weight: 500; }
      .parameter-body { padding: 0 0.85rem 0.85rem; }
      .parameter-add {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 0.55rem;
        padding-bottom: 0.75rem;
        border-bottom: 1px solid var(--graph-border);
      }
      .parameter-add input, .parameter-value, .parameter-limit input {
        min-width: 0;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-text);
        font-family: var(--graph-mono);
      }
      .parameter-add input { width: 100%; height: 2.75rem; padding: 0 0.75rem; font-size: 0.8rem; }
      .parameter-add button, .parameter-remove {
        min-height: 2.75rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-text);
        cursor: pointer;
      }
      .parameter-add button { padding-inline: 0.85rem; font-size: 0.75rem; font-weight: 700; }
      .parameter-add button:hover, .parameter-remove:hover { border-color: var(--graph-accent); color: var(--graph-accent); }
      .parameter-empty { margin: 0.8rem 0 0; color: var(--graph-muted); font-size: 0.75rem; }
      .parameter-empty[hidden] { display: none; }
      .parameter-row { padding-top: 0.9rem; }
      .parameter-row + .parameter-row { margin-top: 0.85rem; border-top: 1px solid var(--graph-border); }
      .parameter-top { display: grid; grid-template-columns: minmax(0, 1fr) 6.5rem auto; gap: 0.55rem; align-items: center; }
      .parameter-name { overflow: hidden; color: var(--graph-accent); font-family: var(--graph-mono); font-size: 0.9rem; font-weight: 750; text-overflow: ellipsis; }
      .parameter-value { width: 100%; height: 2.5rem; padding: 0 0.55rem; font-size: 0.78rem; }
      .parameter-remove { min-width: 2.75rem; padding-inline: 0.55rem; color: var(--graph-muted); font-size: 0.7rem; }
      .parameter-slider { width: 100%; height: 2.75rem; margin: 0.25rem 0 0; accent-color: var(--graph-accent); cursor: pointer; }
      .parameter-limits { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.55rem; }
      .parameter-limit { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.35rem; align-items: center; color: var(--graph-muted); font-size: 0.65rem; }
      .parameter-limit input { width: 100%; height: 2.25rem; padding: 0 0.4rem; font-size: 0.68rem; }
      .parameter-error, .transform-error { margin: 0.65rem 0 0; color: var(--graph-error); font-size: 0.72rem; line-height: 1.5; }
      .parameter-error[hidden], .transform-error[hidden] { display: none; }

      /* ---- 函数变换面板 ---- */
      .transforms {
        margin-top: 0.85rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-panel);
      }
      .transforms summary {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        min-height: 2.85rem;
        padding: 0.65rem 0.85rem;
        border-radius: 0;
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
        list-style: none;
      }
      .transforms summary::-webkit-details-marker { display: none; }
      .transforms summary::after {
        content: "+";
        order: 3;
        color: var(--graph-muted);
        font-family: var(--graph-mono);
        font-size: 1rem;
      }
      .transforms[open] summary::after { content: "−"; }
      .transform-summary { margin-left: auto; color: var(--graph-muted); font-size: 0.7rem; font-weight: 500; }
      .transform-body { padding: 0 0.85rem 0.85rem; }
      .transform-modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; }
      .transform-modes button {
        min-height: 2.5rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-muted);
        font-size: 0.72rem;
        font-weight: 700;
        cursor: pointer;
      }
      .transform-modes button:hover { border-color: var(--graph-accent); }
      .transform-modes button[aria-pressed="true"] {
        border-color: var(--graph-accent);
        background: var(--graph-accent);
        color: #fff;
      }
      .transform-option {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        margin-top: 0.7rem;
        color: var(--graph-muted);
        font-size: 0.72rem;
        font-weight: 500;
        cursor: pointer;
      }
      .transform-option input { width: 0.95rem; height: 0.95rem; accent-color: var(--graph-accent); }
      .transform-panel { margin-top: 0.85rem; padding-top: 0.85rem; border-top: 1px solid var(--graph-border); }
      .transform-panel[hidden] { display: none; }
      .transform-row {
        display: grid;
        grid-template-columns: 5.5rem minmax(0, 1fr) 3.5rem;
        gap: 0.5rem;
        align-items: center;
        margin-top: 0.55rem;
      }
      .transform-row label { color: var(--graph-muted); font-size: 0.7rem; font-weight: 600; }
      .transform-row input[type="range"] { width: 100%; height: 2.4rem; margin: 0; accent-color: var(--graph-accent); cursor: pointer; }
      .transform-badge { color: var(--graph-text); font-family: var(--graph-mono); font-size: 0.72rem; text-align: right; }
      .transform-describe-input {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 0.45rem;
        margin-top: 0.7rem;
      }
      .transform-describe-input input, .matrix-cell input, .transform-number {
        min-width: 0;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-text);
        font-family: var(--graph-mono);
      }
      .transform-describe-input input { width: 100%; height: 2.6rem; padding: 0 0.7rem; font-size: 0.74rem; }
      .transform-describe-input button, .transform-action, .transform-chip, .transform-toggle {
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-text);
        cursor: pointer;
      }
      .transform-describe-input button { padding-inline: 0.85rem; font-size: 0.72rem; font-weight: 700; }
      .transform-describe-input button:hover, .transform-action:hover, .transform-chip:hover, .transform-toggle:hover {
        border-color: var(--graph-accent);
        color: var(--graph-accent);
      }
      .transform-presets, .transform-toggles { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.65rem; }
      .transform-chip { padding: 0.4rem 0.6rem; font-size: 0.68rem; }
      .transform-toggle { padding: 0.45rem 0.7rem; font-size: 0.7rem; font-weight: 650; }
      .transform-toggle[aria-pressed="true"] {
        border-color: var(--graph-accent);
        background: var(--graph-accent-soft);
        color: var(--graph-accent);
      }
      .transform-action { margin-top: 0.7rem; padding: 0.45rem 0.8rem; font-size: 0.7rem; font-weight: 650; }
      .transform-readout {
        margin: 0.6rem 0 0;
        padding: 0.55rem 0.7rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: var(--graph-canvas);
        color: var(--graph-muted);
        font-size: 0.7rem;
        line-height: 1.65;
        overflow-wrap: anywhere;
      }
      .transform-readout strong { color: var(--graph-text); }
      .transform-readout code { color: var(--graph-accent); font-family: var(--graph-mono); }
      .matrix-hint { margin: 0.7rem 0 0; color: var(--graph-muted); font-size: 0.68rem; line-height: 1.6; }
      .matrix-wrap { display: flex; align-items: stretch; gap: 0.3rem; margin-top: 0.5rem; }
      .matrix-bracket { width: 0.55rem; border: 2px solid var(--graph-muted); }
      .matrix-bracket.left { border-right: 0; border-radius: 0; }
      .matrix-bracket.right { border-left: 0; border-radius: 0; }
      .matrix-cells { display: grid; flex: 1; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; }
      .matrix-cell { display: grid; gap: 0.2rem; }
      .matrix-cell span { color: var(--graph-muted); font-family: var(--graph-mono); font-size: 0.6rem; text-align: center; }
      .matrix-cell input { width: 100%; height: 2.35rem; padding: 0 0.25rem; font-size: 0.72rem; text-align: center; }
      .matrix-rotation { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr) 4.2rem; gap: 0.5rem; align-items: center; margin-top: 0.75rem; }
      .matrix-rotation label { color: var(--graph-muted); font-size: 0.7rem; font-weight: 600; }
      .matrix-rotation input[type="range"] { width: 100%; accent-color: var(--graph-accent); }
      .matrix-rotation output { color: var(--graph-text); font-family: var(--graph-mono); font-size: 0.7rem; text-align: right; }
      .legend {
        position: absolute;
        top: 0.85rem;
        left: 0.85rem;
        display: flex;
        flex-wrap: wrap;
        gap: 0.7rem;
        max-width: calc(100% - 5rem);
        padding: 0.4rem 0.6rem;
        border: 1px solid var(--graph-border);
        border-radius: 0;
        background: color-mix(in oklch, var(--graph-canvas) 88%, transparent);
        color: var(--graph-muted);
        font-size: 0.68rem;
        pointer-events: none;
      }
      .legend[hidden] { display: none; }
      .legend span { display: inline-flex; align-items: center; gap: 0.35rem; white-space: nowrap; }
      .swatch { display: inline-block; width: 1.1rem; height: 0; border-top: 2px solid var(--graph-accent); }
      .swatch-original { border-top: 2px dashed var(--graph-original); }
      @media (max-width: 520px) {
        .transform-row, .matrix-rotation { grid-template-columns: 4.4rem minmax(0, 1fr) 3.2rem; }
        .transform-describe-input { grid-template-columns: minmax(0, 1fr); }
        .transform-describe-input button { min-height: 2.5rem; }
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .error {
        margin: 0.75rem 0 0;
        padding: 0.7rem 0.85rem;
        border-radius: 0;
        background: var(--graph-error-soft);
        color: var(--graph-error);
        font-size: 0.8125rem;
        line-height: 1.5;
      }
      .error[hidden] { display: none; }
      .plot {
        position: relative;
        height: 420px;
        min-height: 240px;
        overflow: hidden;
        border-top: 1px solid var(--graph-border);
        background: var(--graph-canvas);
      }
      canvas {
        display: block;
        width: 100%;
        height: 100%;
        cursor: crosshair;
        touch-action: none;
      }
      canvas.dragging { cursor: grabbing; }
      .tools {
        position: absolute;
        top: 0.85rem;
        right: 0.85rem;
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
      }
      .tools[hidden] { display: none; }
      .tool {
        width: 2.75rem;
        height: 2.75rem;
        padding: 0;
        box-shadow: 0 0.25rem 0.75rem color-mix(in oklch, var(--graph-text) 9%, transparent);
      }
      .tool svg { width: 1.1rem; height: 1.1rem; fill: none; stroke: currentColor; stroke-width: 1.8; }
      .readout {
        position: absolute;
        right: 0.85rem;
        bottom: 0.75rem;
        max-width: calc(100% - 1.7rem);
        overflow: hidden;
        color: var(--graph-muted);
        font-family: var(--graph-mono);
        font-size: 0.7rem;
        text-overflow: ellipsis;
        white-space: nowrap;
        pointer-events: none;
      }
      .empty {
        position: absolute;
        inset: 0;
        display: grid;
        place-content: center;
        padding: 2rem;
        color: var(--graph-muted);
        text-align: center;
        pointer-events: none;
      }
      .empty[hidden] { display: none; }
      .empty strong { margin-bottom: 0.35rem; color: var(--graph-text); font-size: 0.95rem; }
      .empty span { font-size: 0.8rem; }
      .hint { margin: 0.7rem 0 0; color: var(--graph-muted); font-size: 0.72rem; line-height: 1.5; }
      @media (max-width: 520px) {
        .editor { padding: 1rem; }
        .shortcuts { gap: 0.35rem; }
        .shortcut { min-width: 2.65rem; padding-inline: 0.55rem; }
        .hint { display: none; }
      }
      @media (prefers-reduced-motion: reduce) {
        .input-row, .shortcut, .tool { transition: none; }
      }
    </style>
    <section class="shell" aria-label="函数图像生成器">
      <div class="editor">
        <div class="editor-heading">
          <label for="expression">函数表达式</label>
          <span class="status" id="status" data-state="empty" aria-live="polite">等待输入</span>
        </div>
        <div class="input-row" id="input-row" aria-invalid="false">
          <span class="prefix" aria-hidden="true">f(x) =</span>
          <input id="expression" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如：sin(x) + x^2 / 4" aria-describedby="input-hint error" />
        </div>
        <div class="shortcuts" aria-label="常用函数快捷输入">
          <button class="shortcut" type="button" data-insert="sin(" data-cursor="1" aria-label="插入正弦函数">sin</button>
          <button class="shortcut" type="button" data-insert="cos(" data-cursor="1" aria-label="插入余弦函数">cos</button>
          <button class="shortcut" type="button" data-insert="tan(" data-cursor="1" aria-label="插入正切函数">tan</button>
          <button class="shortcut" type="button" data-insert="sqrt(" data-cursor="1" aria-label="插入平方根函数">√</button>
          <button class="shortcut" type="button" data-insert="abs(" data-cursor="1" aria-label="插入绝对值函数">|x|</button>
          <button class="shortcut" type="button" data-insert="^" aria-label="插入幂运算符">xʸ</button>
          <button class="shortcut" type="button" data-insert="exp(" data-cursor="1" aria-label="插入自然指数函数">eˣ</button>
          <button class="shortcut" type="button" data-insert="ln(" data-cursor="1" aria-label="插入自然对数函数">ln</button>
          <button class="shortcut" type="button" data-insert="log(" data-cursor="1" aria-label="插入常用对数函数">log</button>
          <button class="shortcut" type="button" data-insert="pi" aria-label="插入圆周率">π</button>
        </div>
        <p class="error" id="error" role="alert" hidden></p>
        <p class="hint" id="input-hint">支持隐式乘法：2x、2sin(x)、(x+1)(x-1)；log(x) 以 10 为底，ln(x) 为自然对数。</p>
        <div class="editor-panels">
        <details class="parameters" id="parameters-panel">
          <summary><span>参数控制</span><span class="parameter-summary" id="parameter-summary">未定义参数</span></summary>
          <div class="parameter-body">
            <form class="parameter-add" id="parameter-add">
              <label class="sr-only" for="new-parameter-name">新参数名称</label>
              <input id="new-parameter-name" type="text" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="参数名称，例如 a" />
              <button type="submit">添加参数</button>
            </form>
            <p class="parameter-empty" id="parameter-empty">添加参数后，可在表达式中直接引用，例如 a*sin(b*x+c)。</p>
            <div id="parameter-list"></div>
            <p class="parameter-error" id="parameter-error" role="alert" hidden></p>
          </div>
        </details>

        <details class="transforms" id="transforms-panel">
          <summary><span>函数变换</span><span class="transform-summary" id="transform-summary">未启用</span></summary>
          <div class="transform-body">
            <div class="transform-modes" role="group" aria-label="变换类型">
              <button type="button" data-mode="none" aria-pressed="true">不启用</button>
              <button type="button" data-mode="describe" aria-pressed="false">描述变换</button>
              <button type="button" data-mode="matrix" aria-pressed="false">矩阵变换</button>
            </div>
            <label class="transform-option">
              <input type="checkbox" id="show-original" checked />
              <span>显示原函数 f(x)（虚线对照）</span>
            </label>

            <div class="transform-panel" id="describe-panel" hidden>
              <div class="transform-row">
                <label for="describe-h">水平平移 h</label>
                <input type="range" id="describe-h" data-describe="h" min="-10" max="10" step="0.1" value="0" />
                <span class="transform-badge" data-badge="h">0</span>
              </div>
              <div class="transform-row">
                <label for="describe-k">垂直平移 k</label>
                <input type="range" id="describe-k" data-describe="k" min="-10" max="10" step="0.1" value="0" />
                <span class="transform-badge" data-badge="k">0</span>
              </div>
              <div class="transform-row">
                <label for="describe-sx">水平伸缩 sx</label>
                <input type="range" id="describe-sx" data-describe="sx" min="0.2" max="4" step="0.05" value="1" />
                <span class="transform-badge" data-badge="sx">1</span>
              </div>
              <div class="transform-row">
                <label for="describe-sy">垂直伸缩 sy</label>
                <input type="range" id="describe-sy" data-describe="sy" min="0.2" max="4" step="0.05" value="1" />
                <span class="transform-badge" data-badge="sy">1</span>
              </div>
              <div class="transform-toggles">
                <button class="transform-toggle" type="button" data-reflect="x" aria-pressed="false">关于 x 轴翻转</button>
                <button class="transform-toggle" type="button" data-reflect="y" aria-pressed="false">关于 y 轴翻转</button>
              </div>
              <form class="transform-describe-input" id="describe-form">
                <label class="sr-only" for="describe-text-input">中文变换描述</label>
                <input id="describe-text-input" type="text" autocomplete="off" spellcheck="false" placeholder="例如：向右平移 2，纵向拉伸 1.5 倍" />
                <button type="submit">应用描述</button>
              </form>
              <div class="transform-presets" aria-label="描述变换预设">
                <button class="transform-chip" type="button" data-description="恒等">恒等</button>
                <button class="transform-chip" type="button" data-description="向右平移 2，向上平移 1">右移 2 · 上移 1</button>
                <button class="transform-chip" type="button" data-description="纵向拉伸 2 倍">纵向 ×2</button>
                <button class="transform-chip" type="button" data-description="横向压缩 2 倍，关于 x 轴翻转">横压 ½ · 翻 x</button>
                <button class="transform-chip" type="button" data-description="关于原点对称">关于原点</button>
              </div>
              <p class="transform-readout" id="describe-text"></p>
              <p class="transform-readout" id="describe-formula"></p>
              <p class="transform-readout" id="describe-matrix"></p>
              <button class="transform-action" type="button" id="describe-reset">重置为恒等</button>
            </div>

            <div class="transform-panel" id="matrix-panel" hidden>
              <div class="transform-presets" aria-label="矩阵变换预设">
                <button class="transform-chip" type="button" data-preset="identity">恒等 I</button>
                <button class="transform-chip" type="button" data-preset="reflectX">关于 x 轴</button>
                <button class="transform-chip" type="button" data-preset="reflectY">关于 y 轴</button>
                <button class="transform-chip" type="button" data-preset="origin">关于原点</button>
                <button class="transform-chip" type="button" data-preset="diagonal">关于 y=x</button>
                <button class="transform-chip" type="button" data-preset="rotate90">旋转 90°</button>
                <button class="transform-chip" type="button" data-preset="shearX">水平剪切</button>
                <button class="transform-chip" type="button" data-preset="shearY">垂直剪切</button>
                <button class="transform-chip" type="button" data-preset="projectX">投影到 x 轴</button>
                <button class="transform-chip" type="button" data-preset="scale2">放大 2×</button>
              </div>
              <div class="matrix-rotation">
                <label for="matrix-angle">快速旋转 θ</label>
                <input type="range" id="matrix-angle" min="0" max="360" step="1" value="0" />
                <output id="matrix-angle-value" for="matrix-angle">自定义</output>
              </div>
              <p class="matrix-hint">列依次为 x 系数、y 系数、平移量：(x′, y′) = (m₁₁x + m₁₂y + tₓ, m₂₁x + m₂₂y + tᵧ)</p>
              <div class="matrix-wrap">
                <div class="matrix-bracket left" aria-hidden="true"></div>
                <div class="matrix-cells">
                  <label class="matrix-cell"><span>m₁₁</span><input data-matrix="m11" type="number" step="any" value="1" /></label>
                  <label class="matrix-cell"><span>m₁₂</span><input data-matrix="m12" type="number" step="any" value="0" /></label>
                  <label class="matrix-cell"><span>tₓ</span><input data-matrix="tx" type="number" step="any" value="0" /></label>
                  <label class="matrix-cell"><span>m₂₁</span><input data-matrix="m21" type="number" step="any" value="0" /></label>
                  <label class="matrix-cell"><span>m₂₂</span><input data-matrix="m22" type="number" step="any" value="1" /></label>
                  <label class="matrix-cell"><span>tᵧ</span><input data-matrix="ty" type="number" step="any" value="0" /></label>
                </div>
                <div class="matrix-bracket right" aria-hidden="true"></div>
              </div>
              <p class="transform-readout" id="matrix-info"></p>
              <button class="transform-action" type="button" id="matrix-reset">重置为恒等</button>
            </div>

            <p class="transform-error" id="transform-error" role="alert" hidden></p>
          </div>
        </details>
        </div>
      </div>
      <div class="plot" id="plot">
        <canvas id="canvas" tabindex="0" role="img" aria-label="函数图像。使用滚轮缩放，拖拽平移；键盘加减键缩放，方向键平移，数字 0 重置。"></canvas>
        <div class="legend" id="legend" hidden>
          <span><i class="swatch swatch-original"></i>原函数 f(x)</span>
          <span><i class="swatch"></i>变换后</span>
        </div>
        <div class="tools" id="tools" aria-label="图像视图工具">
          <button class="tool" id="zoom-in" type="button" aria-label="放大图像" title="放大">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5 21 21M7.5 10.5h6M10.5 7.5v6"></path></svg>
          </button>
          <button class="tool" id="zoom-out" type="button" aria-label="缩小图像" title="缩小">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5 21 21M7.5 10.5h6"></path></svg>
          </button>
          <button class="tool" id="reset" type="button" aria-label="重置坐标范围" title="重置视图">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.7 7.3M4 4v6h6"></path></svg>
          </button>
        </div>
        <div class="empty" id="empty">
          <strong>输入一个关于 x 的表达式</strong>
          <span>图像会随输入实时更新</span>
        </div>
        <div class="readout" id="readout" aria-hidden="true"></div>
      </div>
    </section>
  `;

  class FunctionGrapherElement extends BaseElement {
    static get observedAttributes() {
      return ['expression', 'parameters', 'transform', 'show-original', 'width', 'height', 'x-min', 'x-max', 'y-min', 'y-max', 'line-color', 'line-width', 'show-grid', 'show-toolbar'];
    }

    constructor() {
      super();
      if (!this.attachShadow) {
        return;
      }
      this.attachShadow({ mode: 'open' });
      this.shadowRoot.innerHTML = COMPONENT_TEMPLATE;
      this.input = this.shadowRoot.getElementById('expression');
      this.canvas = this.shadowRoot.getElementById('canvas');
      this.plot = this.shadowRoot.getElementById('plot');
      this.context = this.canvas.getContext('2d');
      this.compiled = null;
      this.parameters = [];
      this.parameterValues = Object.create(null);
      this.attributeParameters = null;
      this.transformMode = 'none';
      this.describeState = { ...IDENTITY_DESCRIBE };
      this.matrixState = { ...IDENTITY_MATRIX };
      this.showOriginal = true;
      this.rotationAngle = null;
      this.attributeTransform = null;
      this.view = { ...DEFAULT_VIEW };
      this.initialView = { ...DEFAULT_VIEW };
      this.width = 0;
      this.height = 0;
      this.frame = 0;
      this.inputTimer = 0;
      this.pointers = new Map();
      this.isConnectedOnce = false;
      this.handleResize = this.handleResize.bind(this);
    }

    connectedCallback() {
      this.applyAttributes();
      this.view = { ...this.initialView };
      if (!this.isConnectedOnce) {
        this.bindEvents();
        this.isConnectedOnce = true;
      }
      if (global.ResizeObserver) {
        this.resizeObserver = new global.ResizeObserver(this.handleResize);
        this.resizeObserver.observe(this.plot);
      } else {
        global.addEventListener('resize', this.handleResize);
      }
      this.handleResize();
    }

    disconnectedCallback() {
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
      }
      global.removeEventListener('resize', this.handleResize);
      global.clearTimeout(this.inputTimer);
      if (this.frame) {
        global.cancelAnimationFrame(this.frame);
        this.frame = 0;
      }
    }

    attributeChangedCallback(name, oldValue, newValue) {
      if (!this.input || oldValue === newValue || !this.isConnected || this.configuring) {
        return;
      }
      if (name === 'expression') {
        this.input.value = newValue || '';
        this.updateExpression();
      } else if (['x-min', 'x-max', 'y-min', 'y-max'].includes(name)) {
        this.applyViewAttributes();
      } else if (name === 'transform') {
        this.applyTransformAttribute();
      } else if (name === 'show-original') {
        this.showOriginal = newValue !== 'false';
        this.syncTransformInputs();
        this.applyTransformState();
      } else {
        this.applyAttributes();
      }
    }

    get expression() {
      return this.input ? this.input.value : this.getAttribute('expression') || '';
    }

    set expression(value) {
      this.setExpression(value);
    }

    get options() {
      return {
        expression: this.expression,
        width: this.getAttribute('width'),
        height: this.getAttribute('height'),
        ...this.getView(),
        lineColor: this.getAttribute('line-color'),
        lineWidth: this.getAttribute('line-width'),
        showGrid: this.getAttribute('show-grid') !== 'false',
        showToolbar: this.getAttribute('show-toolbar') !== 'false',
        parameters: this.getParameters(),
        transform: this.getTransform(),
        showOriginal: this.showOriginal,
      };
    }

    setExpression(value) {
      this.setAttribute('expression', String(value ?? ''));
    }

    /* ---------------- 函数变换 API ---------------- */

    // config: { type:'none'|'describe'|'matrix', ... } 或 JSON 字符串；null 表示不启用。
    setTransform(config = null, rotation = null) {
      let source = config;
      if (typeof source === 'string') {
        try {
          source = JSON.parse(source);
        } catch (error) {
          throw new SyntaxError(`transform 不是合法 JSON：${error.message}`);
        }
      }
      if (source === null || source === undefined) source = { type: 'none' };
      if (Array.isArray(source)) {
        source = { type: 'matrix', m11: source[0], m12: source[1], tx: source[2], m21: source[3], m22: source[4], ty: source[5] };
      }
      if (!source || typeof source !== 'object') {
        throw new TypeError('transform 配置必须是对象、6 元素数组或 JSON 字符串');
      }
      let declared = source.type;
      if (declared === undefined || declared === null || declared === '') {
        if (MATRIX_KEYS.some((key) => key in source)) declared = 'matrix';
        else if (['h', 'k', 'sx', 'sy', 'reflectX', 'reflectY'].some((key) => key in source)) declared = 'describe';
        else declared = 'none';
      }
      let type = String(declared).toLowerCase();
      if (type === 'off' || type === 'identity') type = 'none';
      if (!['none', 'describe', 'matrix'].includes(type)) {
        throw new RangeError('transform.type 必须是 none、describe 或 matrix');
      }
      this.transformMode = type;
      if (type === 'describe') this.describeState = normalizeDescribe(source);
      if (type === 'matrix') this.matrixState = normalizeMatrix(source);
      if (Object.prototype.hasOwnProperty.call(source, 'showOriginal')) {
        this.showOriginal = source.showOriginal !== false && source.showOriginal !== 'false';
      }
      this.rotationAngle = type === 'matrix' ? rotation : null;
      this.shadowRoot.getElementById('transform-error').hidden = true;
      this.syncTransformInputs();
      this.applyTransformState();
      return this;
    }

    // 返回可直接再传给 setTransform 的扁平配置。
    getTransform() {
      const result = { type: this.transformMode, showOriginal: this.showOriginal };
      if (this.transformMode === 'describe') Object.assign(result, this.describeState);
      if (this.transformMode === 'matrix') Object.assign(result, this.matrixState);
      return result;
    }

    // 当前生效的 2×3 仿射矩阵。
    getTransformMatrix() {
      if (this.transformMode === 'describe') return describeToMatrix(this.describeState);
      if (this.transformMode === 'matrix') return { ...this.matrixState };
      return { ...IDENTITY_MATRIX };
    }

    resetTransform() {
      return this.setTransform({ type: 'none' });
    }

    // `transform` 属性允许只写 HTML 就指定变换，无需调用 setTransform()。
    applyTransformAttribute() {
      const raw = this.getAttribute('transform');
      if (raw === this.attributeTransform) {
        return;
      }
      this.attributeTransform = raw;
      if (raw === null || raw.trim() === '') {
        if (this.transformMode !== 'none') this.setTransform({ type: 'none' });
        return;
      }
      try {
        this.setTransform(JSON.parse(raw));
        this.shadowRoot.getElementById('transform-error').hidden = true;
      } catch (error) {
        this.showTransformError(`transform 属性无效：${error.message}`);
      }
    }

    syncTransformInputs() {
      const root = this.shadowRoot;
      for (const button of root.querySelectorAll('.transform-modes button')) {
        button.setAttribute('aria-pressed', String(button.dataset.mode === this.transformMode));
      }
      root.getElementById('show-original').checked = this.showOriginal;
      root.getElementById('describe-panel').hidden = this.transformMode !== 'describe';
      root.getElementById('matrix-panel').hidden = this.transformMode !== 'matrix';
      if (this.transformMode !== 'none') root.getElementById('transforms-panel').open = true;
      for (const input of root.querySelectorAll('[data-describe]')) {
        input.value = String(this.describeState[input.dataset.describe]);
      }
      for (const button of root.querySelectorAll('[data-reflect]')) {
        const key = button.dataset.reflect === 'x' ? 'reflectX' : 'reflectY';
        button.setAttribute('aria-pressed', String(Boolean(this.describeState[key])));
      }
      for (const input of root.querySelectorAll('[data-matrix]')) {
        input.value = formatNumber(this.matrixState[input.dataset.matrix]);
      }
      root.getElementById('matrix-angle').value = String(this.rotationAngle ?? 0);
      root.getElementById('matrix-angle-value').textContent = this.rotationAngle == null
        ? '自定义'
        : `${this.rotationAngle}°`;
    }

    renderTransformReadouts() {
      const root = this.shadowRoot;
      const active = this.transformMode !== 'none';
      const names = { none: '未启用', describe: '描述变换', matrix: '矩阵变换' };
      const matrix = this.getTransformMatrix();
      root.getElementById('transform-summary').textContent = active
        ? `${names[this.transformMode]}${isIdentityMatrix(matrix) ? ' · 恒等' : ''}`
        : '未启用';
      root.getElementById('legend').hidden = !active || !this.showOriginal;
      root.getElementById('describe-text').textContent = describeToText(this.describeState);
      root.getElementById('describe-formula').textContent = describeToFormula(this.describeState);
      const described = describeToMatrix(this.describeState);
      root.getElementById('describe-matrix').textContent =
        `等效矩阵 ${matrixToText(described)} · det = ${formatNumber(determinant(described))}`;
      const det = determinant(matrix);
      const functionForm = Math.abs(matrix.m12) < 1e-12 && Math.abs(matrix.m11) > 1e-12;
      root.getElementById('matrix-info').textContent =
        `det = ${formatNumber(det)} · 面积缩放 ${formatNumber(Math.abs(det))} 倍 · ` +
        `${det < 0 ? '改变定向（含镜像）' : det > 0 ? '保持定向' : '不可逆：图像被压扁'} · ` +
        `变换后${functionForm ? '仍是 y = g(x) 形式' : '不再是 y = g(x)，按参数曲线绘制'}`;
      for (const badge of root.querySelectorAll('[data-badge]')) {
        badge.textContent = formatNumber(this.describeState[badge.dataset.badge]);
      }
      this.updateCanvasLabel();
    }

    applyTransformState() {
      this.renderTransformReadouts();
      this.requestDraw();
      this.emitTransformChange();
    }

    emitTransformChange() {
      this.dispatchEvent(new CustomEvent('transform-change', {
        bubbles: true,
        composed: true,
        detail: { transform: this.getTransform(), matrix: this.getTransformMatrix() },
      }));
    }

    showTransformError(message) {
      const error = this.shadowRoot.getElementById('transform-error');
      error.textContent = message;
      error.hidden = false;
      this.shadowRoot.getElementById('transforms-panel').open = true;
    }

    updateCanvasLabel() {
      const expression = this.expression;
      if (!expression.trim()) {
        this.canvas.setAttribute('aria-label', '空白函数图像，请输入表达式');
        return;
      }
      const label = this.transformMode === 'none'
        ? `函数 f(x) = ${expression} 的图像`
        : `函数 f(x) = ${expression} 经${this.transformMode === 'describe' ? '描述' : '矩阵'}变换后的图像`;
      this.canvas.setAttribute('aria-label', `${label}，可缩放和平移`);
    }

    setParameters(definitions = []) {
      if (!Array.isArray(definitions)) {
        throw new TypeError('参数定义必须是数组');
      }
      const reserved = new Set(['x', 'pi', 'e', ...Object.keys(FUNCTION_DEFS)]);
      const names = new Set();
      const values = Object.create(null);
      const normalized = definitions.map((definition) => {
        const name = String(definition?.name ?? '').trim().toLowerCase();
        if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
          throw new SyntaxError('参数名称须以字母或下划线开头，且只能包含字母、数字和下划线');
        }
        if (reserved.has(name)) {
          throw new SyntaxError(`“${name}”是内置变量或函数名，不能用作参数名`);
        }
        if (names.has(name)) {
          throw new SyntaxError(`参数“${name}”重复定义`);
        }
        names.add(name);
        const min = Number(definition.min ?? -5);
        const max = Number(definition.max ?? 5);
        const step = Number(definition.step ?? 0.1);
        if (![min, max, step].every(Number.isFinite)) {
          throw new TypeError(`参数“${name}”的范围和步长必须是有限数字`);
        }
        if (max <= min) {
          throw new RangeError(`参数“${name}”的最大值必须大于最小值`);
        }
        if (step <= 0 || step > max - min) {
          throw new RangeError(`参数“${name}”的步长必须大于 0 且不超过参数范围`);
        }
        const initialValue = Number(definition.value ?? min);
        if (!Number.isFinite(initialValue)) {
          throw new TypeError(`参数“${name}”的初始值必须是有限数字`);
        }
        const parameter = { name, min, max, step, value: min };
        parameter.value = this.snapParameterValue(parameter, initialValue);
        values[name] = parameter.value;
        return parameter;
      });
      this.parameters = normalized;
      this.parameterValues = values;
      this.renderParameters();
      this.updateExpression();
      this.emitParametersChange();
      return this;
    }

    setParameter(name, value) {
      const normalizedName = String(name).toLowerCase();
      const parameter = this.parameters.find((item) => item.name === normalizedName);
      if (!parameter) {
        throw new RangeError(`参数“${name}”尚未定义`);
      }
      if (!Number.isFinite(Number(value))) {
        throw new TypeError(`参数“${normalizedName}”的值必须是有限数字`);
      }
      const nextValue = this.snapParameterValue(parameter, Number(value));
      this.parameterValues[normalizedName] = nextValue;
      this.shadowRoot.getElementById('parameter-error').hidden = true;
      this.syncParameter(normalizedName, nextValue);
      this.requestDraw();
      this.dispatchEvent(new CustomEvent('parameter-change', {
        bubbles: true,
        composed: true,
        detail: { name: normalizedName, value: nextValue, parameters: this.getParameters() },
      }));
      return this;
    }

    getParameters() {
      return this.parameters.map((parameter) => ({
        ...parameter,
        value: this.parameterValues[parameter.name],
      }));
    }

    removeParameter(name) {
      const normalizedName = String(name).toLowerCase();
      return this.setParameters(this.getParameters().filter((parameter) => parameter.name !== normalizedName));
    }

    snapParameterValue(parameter, value) {
      const clamped = Math.min(parameter.max, Math.max(parameter.min, value));
      const steps = Math.round((clamped - parameter.min) / parameter.step);
      const snapped = Number((parameter.min + steps * parameter.step).toPrecision(12));
      return Math.min(parameter.max, Math.max(parameter.min, snapped));
    }

    configure(options = {}) {
      this.configuring = true;
      const attributeMap = {
        expression: 'expression',
        width: 'width',
        height: 'height',
        xMin: 'x-min',
        xMax: 'x-max',
        yMin: 'y-min',
        yMax: 'y-max',
        lineColor: 'line-color',
        lineWidth: 'line-width',
        showGrid: 'show-grid',
        showToolbar: 'show-toolbar',
        transform: 'transform',
        showOriginal: 'show-original',
      };
      for (const [key, attribute] of Object.entries(attributeMap)) {
        if (Object.prototype.hasOwnProperty.call(options, key)) {
          const value = options[key];
          const raw = key === 'transform' && value && typeof value === 'object'
            ? JSON.stringify(value)
            : String(value);
          this.setAttribute(attribute, raw);
        }
      }
      if (Object.prototype.hasOwnProperty.call(options, 'expression')) {
        this.input.value = this.getAttribute('expression') || '';
      }
      this.configuring = false;
      this.applyAttributes();
      this.applyViewAttributes(true);
      if (Object.prototype.hasOwnProperty.call(options, 'parameters')) {
        this.setParameters(options.parameters);
      }
      this.emitViewChange();
      return this;
    }

    setView(view) {
      const next = { ...this.view, ...view };
      const values = [next.xMin, next.xMax, next.yMin, next.yMax].map(Number);
      if (values.some((value) => !Number.isFinite(value))) {
        throw new TypeError('坐标范围必须是有限数字');
      }
      if (next.xMax <= next.xMin || next.yMax <= next.yMin) {
        throw new RangeError('坐标范围的最大值必须大于最小值');
      }
      this.view = {
        xMin: Number(next.xMin),
        xMax: Number(next.xMax),
        yMin: Number(next.yMin),
        yMax: Number(next.yMax),
      };
      this.requestDraw();
      this.emitViewChange();
      return this;
    }

    getView() {
      return { ...this.view };
    }

    resetView() {
      this.view = { ...this.initialView };
      this.requestDraw();
      this.emitViewChange();
    }

    zoom(factor, anchor) {
      if (!Number.isFinite(factor) || factor <= 0) {
        throw new RangeError('缩放系数必须是正数');
      }
      const center = anchor || {
        x: (this.view.xMin + this.view.xMax) / 2,
        y: (this.view.yMin + this.view.yMax) / 2,
      };
      this.view = {
        xMin: center.x + (this.view.xMin - center.x) * factor,
        xMax: center.x + (this.view.xMax - center.x) * factor,
        yMin: center.y + (this.view.yMin - center.y) * factor,
        yMax: center.y + (this.view.yMax - center.y) * factor,
      };
      this.requestDraw();
      this.emitViewChange();
    }

    applyAttributes() {
      const width = this.getAttribute('width');
      const height = this.getAttribute('height');
      this.style.width = width ? this.toCssSize(width) : '';
      this.plot.style.height = height ? this.toCssSize(height) : '';
      if (this.hasAttribute('line-color')) {
        this.style.setProperty('--graph-accent', this.getAttribute('line-color'));
      }
      this.shadowRoot.getElementById('tools').hidden = this.getAttribute('show-toolbar') === 'false';
      if (this.hasAttribute('show-original')) {
        this.showOriginal = this.getAttribute('show-original') !== 'false';
      }
      if (!this.input.value && this.hasAttribute('expression')) {
        this.input.value = this.getAttribute('expression');
      }
      this.applyViewAttributes(false);
      this.applyParameterAttribute();
      this.applyTransformAttribute();
      this.syncTransformInputs();
      this.renderTransformReadouts();
      this.updateExpression(false);
      this.handleResize();
    }

    // `parameters` 属性允许只写 HTML 就声明滑块，无需调用 setParameters()。
    applyParameterAttribute() {
      const raw = this.getAttribute('parameters');
      if (raw === this.attributeParameters) {
        return;
      }
      this.attributeParameters = raw;
      if (raw === null || raw.trim() === '') {
        if (this.parameters.length) {
          this.setParameters([]);
        }
        return;
      }
      try {
        this.setParameters(JSON.parse(raw));
        this.shadowRoot.getElementById('parameter-error').hidden = true;
      } catch (error) {
        this.showParameterError(`parameters 属性无效：${error.message}`);
      }
    }

    applyViewAttributes(resetCurrent = true) {
      this.configurationError = '';
      const read = (name, fallback) => {
        const raw = this.getAttribute(name);
        if (raw === null || raw.trim() === '') {
          return fallback;
        }
        const value = Number(raw);
        return Number.isFinite(value) ? value : fallback;
      };
      const next = {
        xMin: read('x-min', DEFAULT_VIEW.xMin),
        xMax: read('x-max', DEFAULT_VIEW.xMax),
        yMin: read('y-min', DEFAULT_VIEW.yMin),
        yMax: read('y-max', DEFAULT_VIEW.yMax),
      };
      if (next.xMax <= next.xMin || next.yMax <= next.yMin) {
        this.showConfigurationError('坐标范围无效，已使用默认范围。请确保最大值大于最小值。');
        Object.assign(next, DEFAULT_VIEW);
      }
      this.initialView = { ...next };
      if (resetCurrent) {
        this.view = { ...next };
      }
      this.requestDraw();
    }

    toCssSize(value) {
      const text = String(value).trim();
      return /^-?\d+(?:\.\d+)?$/.test(text) ? `${text}px` : text;
    }

    bindEvents() {
      this.input.addEventListener('input', () => {
        global.clearTimeout(this.inputTimer);
        this.inputTimer = global.setTimeout(() => this.updateExpression(), 100);
      });
      this.input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          global.clearTimeout(this.inputTimer);
          this.updateExpression();
        }
      });
      this.shadowRoot.querySelectorAll('[data-insert]').forEach((button) => {
        button.addEventListener('click', () => this.insertText(button.dataset.insert, Number(button.dataset.cursor || 0)));
      });
      this.shadowRoot.getElementById('parameter-add').addEventListener('submit', (event) => {
        event.preventDefault();
        const nameInput = this.shadowRoot.getElementById('new-parameter-name');
        try {
          this.setParameters([
            ...this.getParameters(),
            { name: nameInput.value, min: -5, max: 5, step: 0.1, value: 1 },
          ]);
          nameInput.value = '';
          this.shadowRoot.getElementById('parameters-panel').open = true;
        } catch (error) {
          this.showParameterError(error.message);
          nameInput.focus();
        }
      });
      this.shadowRoot.getElementById('zoom-in').addEventListener('click', () => this.zoom(0.8));
      this.shadowRoot.getElementById('zoom-out').addEventListener('click', () => this.zoom(1.25));
      this.shadowRoot.getElementById('reset').addEventListener('click', () => this.resetView());
      this.canvas.addEventListener('wheel', (event) => this.handleWheel(event), { passive: false });
      this.canvas.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
      this.canvas.addEventListener('pointermove', (event) => this.handlePointerMove(event));
      this.canvas.addEventListener('pointerup', (event) => this.handlePointerUp(event));
      this.canvas.addEventListener('pointercancel', (event) => this.handlePointerUp(event));
      this.canvas.addEventListener('pointerleave', () => {
        if (!this.pointers.size) {
          this.shadowRoot.getElementById('readout').textContent = '';
        }
      });
      this.canvas.addEventListener('keydown', (event) => this.handleCanvasKeydown(event));
      this.bindTransformEvents();
    }

    bindTransformEvents() {
      const root = this.shadowRoot;
      for (const button of root.querySelectorAll('.transform-modes button')) {
        button.addEventListener('click', () => {
          const mode = button.dataset.mode;
          const config = mode === 'describe'
            ? { type: 'describe', ...this.describeState }
            : mode === 'matrix' ? { type: 'matrix', ...this.matrixState } : { type: 'none' };
          this.setTransform(config);
        });
      }
      root.getElementById('show-original').addEventListener('change', (event) => {
        this.showOriginal = event.target.checked;
        this.syncTransformInputs();
        this.applyTransformState();
      });
      for (const input of root.querySelectorAll('[data-describe]')) {
        input.addEventListener('input', () => {
          this.describeState[input.dataset.describe] = Number(input.value);
          this.applyTransformState();
        });
      }
      for (const button of root.querySelectorAll('[data-reflect]')) {
        button.addEventListener('click', () => {
          const key = button.dataset.reflect === 'x' ? 'reflectX' : 'reflectY';
          this.describeState[key] = !this.describeState[key];
          this.syncTransformInputs();
          this.applyTransformState();
        });
      }
      const applyDescription = () => {
        const input = root.getElementById('describe-text-input');
        try {
          this.setTransform({ type: 'describe', ...parseTransformDescription(input.value) });
        } catch (error) {
          this.showTransformError(error.message);
        }
      };
      root.getElementById('describe-form').addEventListener('submit', (event) => {
        event.preventDefault();
        applyDescription();
      });
      for (const button of root.querySelectorAll('[data-description]')) {
        button.addEventListener('click', () => {
          root.getElementById('describe-text-input').value = button.dataset.description;
          applyDescription();
        });
      }
      root.getElementById('describe-reset').addEventListener('click', () => {
        this.describeState = { ...IDENTITY_DESCRIBE };
        this.setTransform({ type: 'describe', ...this.describeState });
      });
      for (const button of root.querySelectorAll('[data-preset]')) {
        button.addEventListener('click', () => {
          this.setTransform({ type: 'matrix', ...normalizeMatrix(MATRIX_PRESETS[button.dataset.preset]) });
        });
      }
      const angle = root.getElementById('matrix-angle');
      angle.addEventListener('input', () => {
        const degrees = Number(angle.value);
        this.setTransform({ type: 'matrix', ...rotationMatrix(degrees) }, degrees);
      });
      for (const input of root.querySelectorAll('[data-matrix]')) {
        input.addEventListener('change', () => {
          const values = {};
          for (const cell of root.querySelectorAll('[data-matrix]')) {
            if (cell.value.trim() === '' || !Number.isFinite(Number(cell.value))) {
              this.showTransformError('矩阵元素必须是有限数字，已恢复上一次有效矩阵。');
              this.syncTransformInputs();
              return;
            }
            values[cell.dataset.matrix] = Number(cell.value);
          }
          this.setTransform({ type: 'matrix', ...values });
        });
      }
      root.getElementById('matrix-reset').addEventListener('click', () => {
        this.setTransform({ type: 'matrix', ...IDENTITY_MATRIX });
      });
    }

    renderParameters() {
      const list = this.shadowRoot.getElementById('parameter-list');
      list.replaceChildren();
      this.shadowRoot.getElementById('parameter-summary').textContent = this.parameters.length
        ? `${this.parameters.length} 个参数`
        : '未定义参数';
      this.shadowRoot.getElementById('parameter-empty').hidden = this.parameters.length > 0;
      this.shadowRoot.getElementById('parameter-error').hidden = true;
      if (this.parameters.length) {
        this.shadowRoot.getElementById('parameters-panel').open = true;
      }
      for (const parameter of this.parameters) {
        const row = global.document.createElement('div');
        row.className = 'parameter-row';
        row.dataset.parameter = parameter.name;
        row.innerHTML = `
          <div class="parameter-top">
            <code class="parameter-name"></code>
            <label><span class="sr-only">参数当前值</span><input class="parameter-value" type="number" /></label>
            <button class="parameter-remove" type="button">删除</button>
          </div>
          <input class="parameter-slider" type="range" />
          <div class="parameter-limits">
            <label class="parameter-limit">最小<input data-field="min" type="number" step="any" required /></label>
            <label class="parameter-limit">最大<input data-field="max" type="number" step="any" required /></label>
            <label class="parameter-limit">步长<input data-field="step" type="number" min="0" step="any" required /></label>
          </div>
        `;
        row.querySelector('.parameter-name').textContent = parameter.name;
        const slider = row.querySelector('.parameter-slider');
        const valueInput = row.querySelector('.parameter-value');
        slider.min = String(parameter.min);
        slider.max = String(parameter.max);
        slider.step = String(parameter.step);
        slider.value = String(parameter.value);
        slider.setAttribute('aria-label', `参数 ${parameter.name}，范围 ${parameter.min} 到 ${parameter.max}`);
        valueInput.min = String(parameter.min);
        valueInput.max = String(parameter.max);
        valueInput.step = String(parameter.step);
        valueInput.value = String(parameter.value);
        valueInput.setAttribute('aria-label', `参数 ${parameter.name} 的当前值`);
        row.querySelector('.parameter-remove').setAttribute('aria-label', `删除参数 ${parameter.name}`);
        for (const input of row.querySelectorAll('[data-field]')) {
          input.value = String(parameter[input.dataset.field]);
          input.setAttribute('aria-label', `参数 ${parameter.name} 的${{ min: '最小值', max: '最大值', step: '步长' }[input.dataset.field]}`);
        }
        slider.addEventListener('input', () => this.setParameter(parameter.name, Number(slider.value)));
        valueInput.addEventListener('change', () => {
          if (!valueInput.checkValidity()) {
            this.showParameterError(`请输入 ${parameter.min} 到 ${parameter.max} 之间、符合步长 ${parameter.step} 的数值。`);
            return;
          }
          this.setParameter(parameter.name, Number(valueInput.value));
        });
        for (const input of row.querySelectorAll('[data-field]')) {
          input.addEventListener('change', () => {
            if (!input.checkValidity()) {
              this.showParameterError('参数范围和步长必须是有效的有限数字。');
              return;
            }
            const definitions = this.getParameters();
            const target = definitions.find((item) => item.name === parameter.name);
            target[input.dataset.field] = Number(input.value);
            try {
              this.setParameters(definitions);
            } catch (error) {
              this.renderParameters();
              this.showParameterError(error.message);
            }
          });
        }
        row.querySelector('.parameter-remove').addEventListener('click', () => this.removeParameter(parameter.name));
        list.append(row);
      }
    }

    syncParameter(name, value) {
      const row = [...this.shadowRoot.querySelectorAll('.parameter-row')]
        .find((item) => item.dataset.parameter === name);
      if (!row) {
        return;
      }
      const formatted = String(value);
      row.querySelector('.parameter-slider').value = formatted;
      row.querySelector('.parameter-value').value = formatted;
      row.querySelector('.parameter-value').setAttribute('aria-valuetext', formatted);
    }

    showParameterError(message) {
      const error = this.shadowRoot.getElementById('parameter-error');
      error.textContent = message;
      error.hidden = false;
    }

    insertText(text, cursorOffset = 0) {
      const start = this.input.selectionStart ?? this.input.value.length;
      const end = this.input.selectionEnd ?? start;
      this.input.value = this.input.value.slice(0, start) + text + this.input.value.slice(end);
      const cursor = start + text.length - cursorOffset;
      this.input.focus();
      this.input.setSelectionRange(cursor, cursor);
      global.clearTimeout(this.inputTimer);
      this.updateExpression();
    }

    updateExpression(emit = true) {
      const expression = this.input.value;
      const status = this.shadowRoot.getElementById('status');
      const error = this.shadowRoot.getElementById('error');
      const row = this.shadowRoot.getElementById('input-row');
      error.hidden = true;
      row.setAttribute('aria-invalid', 'false');
      if (!expression.trim()) {
        this.compiled = null;
        status.dataset.state = 'empty';
        status.textContent = '等待输入';
        this.shadowRoot.getElementById('empty').hidden = false;
        this.updateCanvasLabel();
        if (this.configurationError) {
          error.textContent = this.configurationError;
          error.hidden = false;
        }
        if (emit) {
          this.emitExpressionChange(false, null);
        }
        this.requestDraw();
        return;
      }
      try {
        this.compiled = compileExpression(expression, this.parameterValues);
        status.dataset.state = 'valid';
        status.textContent = '图像已更新';
        this.shadowRoot.getElementById('empty').hidden = true;
        this.updateCanvasLabel();
        if (this.configurationError) {
          error.textContent = this.configurationError;
          error.hidden = false;
        }
        if (emit) {
          this.emitExpressionChange(true, null);
        }
      } catch (caught) {
        const detail = caught instanceof ExpressionError
          ? caught
          : new ExpressionError('表达式无法解析，请检查输入');
        status.dataset.state = 'error';
        status.textContent = '请修正表达式';
        row.setAttribute('aria-invalid', 'true');
        error.textContent = `${detail.message}${this.compiled ? '。当前保留上一次有效图像。' : '。'}`;
        error.hidden = false;
        if (emit) {
          this.emitExpressionChange(false, { message: detail.message, position: detail.position });
        }
      }
      this.requestDraw();
    }

    showConfigurationError(message) {
      this.configurationError = message;
      const error = this.shadowRoot.getElementById('error');
      error.textContent = message;
      error.hidden = false;
    }

    emitExpressionChange(valid, error) {
      this.dispatchEvent(new CustomEvent('expression-change', {
        bubbles: true,
        composed: true,
        detail: { expression: this.expression, valid, error },
      }));
    }

    emitParametersChange() {
      this.dispatchEvent(new CustomEvent('parameters-change', {
        bubbles: true,
        composed: true,
        detail: { parameters: this.getParameters() },
      }));
    }

    emitViewChange() {
      this.dispatchEvent(new CustomEvent('view-change', {
        bubbles: true,
        composed: true,
        detail: this.getView(),
      }));
    }

    handleResize() {
      if (!this.canvas || !this.isConnected) {
        return;
      }
      const rectangle = this.plot.getBoundingClientRect();
      if (!rectangle.width || !rectangle.height) {
        return;
      }
      const ratio = global.devicePixelRatio || 1;
      this.width = rectangle.width;
      this.height = rectangle.height;
      this.canvas.width = Math.max(1, Math.round(this.width * ratio));
      this.canvas.height = Math.max(1, Math.round(this.height * ratio));
      this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.requestDraw();
    }

    requestDraw() {
      if (!this.context || this.frame || !this.isConnected) {
        return;
      }
      this.frame = global.requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
    }

    draw() {
      const context = this.context;
      if (!context || !this.width || !this.height) {
        return;
      }
      const styles = global.getComputedStyle(this);
      const color = (name) => styles.getPropertyValue(name).trim();
      context.clearRect(0, 0, this.width, this.height);
      context.fillStyle = color('--graph-canvas');
      context.fillRect(0, 0, this.width, this.height);
      if (this.getAttribute('show-grid') !== 'false') {
        this.drawGrid(color('--graph-grid'), color('--graph-axis'), color('--graph-muted'));
      } else {
        this.drawAxes(color('--graph-axis'));
      }
      if (this.compiled) {
        const active = this.transformMode !== 'none';
        const matrix = active ? this.getTransformMatrix() : null;
        if (active && this.showOriginal) {
          this.drawCurve(color('--graph-original'), { dashed: true, faded: true, width: 1.6 });
        }
        this.drawCurve(color('--graph-accent'), { matrix });
      }
    }

    drawGrid(gridColor, axisColor, labelColor) {
      const context = this.context;
      const xStep = this.niceStep((this.view.xMax - this.view.xMin) / Math.max(1, this.width / 90));
      const yStep = this.niceStep((this.view.yMax - this.view.yMin) / Math.max(1, this.height / 65));
      context.save();
      context.lineWidth = 1;
      context.strokeStyle = gridColor;
      context.fillStyle = labelColor;
      context.font = '11px "SFMono-Regular", Consolas, monospace';
      context.beginPath();
      for (let x = Math.ceil(this.view.xMin / xStep) * xStep; x <= this.view.xMax + xStep * 0.001; x += xStep) {
        const pixel = this.toPixelX(x);
        context.moveTo(pixel, 0);
        context.lineTo(pixel, this.height);
      }
      for (let y = Math.ceil(this.view.yMin / yStep) * yStep; y <= this.view.yMax + yStep * 0.001; y += yStep) {
        const pixel = this.toPixelY(y);
        context.moveTo(0, pixel);
        context.lineTo(this.width, pixel);
      }
      context.stroke();
      this.drawAxes(axisColor);
      const zeroY = this.toPixelY(0);
      const zeroX = this.toPixelX(0);
      const xLabelY = Math.min(this.height - 8, Math.max(16, zeroY + 17));
      const yLabelX = Math.min(this.width - 8, Math.max(8, zeroX + 7));
      context.textAlign = 'center';
      context.textBaseline = 'bottom';
      for (let x = Math.ceil(this.view.xMin / xStep) * xStep; x <= this.view.xMax + xStep * 0.001; x += xStep) {
        if (Math.abs(x) > xStep * 0.001) {
          context.fillText(this.formatTick(x, xStep), this.toPixelX(x), xLabelY);
        }
      }
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      for (let y = Math.ceil(this.view.yMin / yStep) * yStep; y <= this.view.yMax + yStep * 0.001; y += yStep) {
        if (Math.abs(y) > yStep * 0.001) {
          context.fillText(this.formatTick(y, yStep), yLabelX, this.toPixelY(y));
        }
      }
      const includesOrigin = this.view.xMin <= 0 && this.view.xMax >= 0
        && this.view.yMin <= 0 && this.view.yMax >= 0;
      if (includesOrigin) {
        context.fillText('0', yLabelX, xLabelY);
      }
      context.restore();
    }

    drawAxes(axisColor) {
      const context = this.context;
      const zeroX = this.toPixelX(0);
      const zeroY = this.toPixelY(0);
      context.save();
      context.strokeStyle = axisColor;
      context.lineWidth = 1.25;
      context.beginPath();
      if (zeroY >= 0 && zeroY <= this.height) {
        context.moveTo(0, zeroY);
        context.lineTo(this.width, zeroY);
      }
      if (zeroX >= 0 && zeroX <= this.width) {
        context.moveTo(zeroX, 0);
        context.lineTo(zeroX, this.height);
      }
      context.stroke();
      context.restore();
    }

    // matrix 为空时按 y=f(x) 采样当前视口；非空时按扩展定义域采样并把
    // 每个点做仿射变换，绘制成参数曲线（旋转/剪切后通常不再是函数）。
    drawCurve(lineColor, options = {}) {
      const context = this.context;
      const matrix = options.matrix || null;
      const baseWidth = Math.max(0.5, Math.min(12, Number(this.getAttribute('line-width')) || 2.5));
      const lineWidth = options.width || baseWidth;
      context.save();
      context.strokeStyle = lineColor;
      context.lineWidth = lineWidth;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      if (options.dashed) context.setLineDash([6, 5]);
      if (options.faded) context.globalAlpha = 0.72;
      context.beginPath();

      const spanX = this.view.xMax - this.view.xMin;
      const spanY = this.view.yMax - this.view.yMin;
      const centerX = (this.view.xMin + this.view.xMax) / 2;
      const radius = Math.max(spanX, spanY) * 1.5;
      const domainMin = matrix ? centerX - radius : this.view.xMin;
      const domainMax = matrix ? centerX + radius : this.view.xMax;
      const steps = Math.max(2, Math.ceil(this.width / 0.75));
      const step = (domainMax - domainMin) / steps;
      let previous = null;

      for (let index = 0; index <= steps; index += 1) {
        const x = domainMin + index * step;
        const y = this.compiled(x);
        if (!Number.isFinite(y)) {
          previous = null;
          continue;
        }
        const mapped = matrix ? transformPoint(x, y, matrix) : { x, y };
        if (!Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) {
          previous = null;
          continue;
        }
        const px = this.toPixelX(mapped.x);
        const py = this.toPixelY(mapped.y);
        if (Math.abs(px) > 1e7 || Math.abs(py) > 1e7) {
          previous = null;
          continue;
        }
        const current = { px, py, mx: x };
        if (previous && this.shouldConnectPoints(previous, current, matrix)) {
          context.lineTo(px, py);
        } else {
          context.moveTo(px, py);
        }
        previous = current;
      }
      context.stroke();
      context.restore();
    }

    shouldConnectPoints(previous, current, matrix) {
      const limitX = this.width * 1.5;
      const limitY = this.height * 1.5;
      if (Math.abs(current.px - previous.px) <= limitX && Math.abs(current.py - previous.py) <= limitY) {
        return true;
      }
      const middleX = (previous.mx + current.mx) / 2;
      const middleY = this.compiled(middleX);
      if (!Number.isFinite(middleY)) {
        return false;
      }
      const middle = matrix ? transformPoint(middleX, middleY, matrix) : { x: middleX, y: middleY };
      if (!Number.isFinite(middle.x) || !Number.isFinite(middle.y)) {
        return false;
      }
      const middlePixelX = this.toPixelX(middle.x);
      const middlePixelY = this.toPixelY(middle.y);
      const farFromPrevious = Math.abs(middlePixelY - previous.py) > limitY
        || Math.abs(middlePixelX - previous.px) > limitX;
      const farFromCurrent = Math.abs(current.py - middlePixelY) > limitY
        || Math.abs(current.px - middlePixelX) > limitX;
      return !(farFromPrevious && farFromCurrent);
    }

    niceStep(rawStep) {
      const power = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const fraction = rawStep / power;
      const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
      return niceFraction * power;
    }

    formatTick(value, step) {
      const absolute = Math.abs(value);
      if ((absolute >= 1e6 || absolute < 1e-4) && absolute !== 0) {
        return value.toExponential(1);
      }
      const decimals = Math.max(0, Math.min(8, -Math.floor(Math.log10(step))));
      return String(Number(value.toFixed(decimals)));
    }

    toPixelX(x) {
      return ((x - this.view.xMin) / (this.view.xMax - this.view.xMin)) * this.width;
    }

    toPixelY(y) {
      return this.height - ((y - this.view.yMin) / (this.view.yMax - this.view.yMin)) * this.height;
    }

    toMathPoint(clientX, clientY) {
      const rectangle = this.canvas.getBoundingClientRect();
      return {
        x: this.view.xMin + ((clientX - rectangle.left) / rectangle.width) * (this.view.xMax - this.view.xMin),
        y: this.view.yMax - ((clientY - rectangle.top) / rectangle.height) * (this.view.yMax - this.view.yMin),
      };
    }

    handleWheel(event) {
      event.preventDefault();
      const factor = Math.exp(Math.max(-200, Math.min(200, event.deltaY)) * 0.002);
      this.zoom(factor, this.toMathPoint(event.clientX, event.clientY));
    }

    handlePointerDown(event) {
      if (event.button !== 0 && event.pointerType === 'mouse') {
        return;
      }
      this.canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 1) {
        this.panStart = { x: event.clientX, y: event.clientY, view: { ...this.view } };
        this.canvas.classList.add('dragging');
      } else if (this.pointers.size === 2) {
        const points = [...this.pointers.values()];
        this.pinchStart = {
          distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
          centerX: (points[0].x + points[1].x) / 2,
          centerY: (points[0].y + points[1].y) / 2,
          view: { ...this.view },
        };
      }
    }

    handlePointerMove(event) {
      if (!this.pointers.has(event.pointerId)) {
        const point = this.toMathPoint(event.clientX, event.clientY);
        this.shadowRoot.getElementById('readout').textContent = `x: ${this.formatCoordinate(point.x)}   y: ${this.formatCoordinate(point.y)}`;
        return;
      }
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 2 && this.pinchStart) {
        const points = [...this.pointers.values()];
        const distance = Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y));
        const factor = this.pinchStart.distance / distance;
        const original = this.pinchStart.view;
        this.view = { ...original };
        const anchor = this.toMathPoint(this.pinchStart.centerX, this.pinchStart.centerY);
        this.zoom(factor, anchor);
      } else if (this.panStart) {
        const deltaX = ((event.clientX - this.panStart.x) / this.width) * (this.panStart.view.xMax - this.panStart.view.xMin);
        const deltaY = ((event.clientY - this.panStart.y) / this.height) * (this.panStart.view.yMax - this.panStart.view.yMin);
        this.view = {
          xMin: this.panStart.view.xMin - deltaX,
          xMax: this.panStart.view.xMax - deltaX,
          yMin: this.panStart.view.yMin + deltaY,
          yMax: this.panStart.view.yMax + deltaY,
        };
        this.requestDraw();
      }
    }

    handlePointerUp(event) {
      this.pointers.delete(event.pointerId);
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
      if (!this.pointers.size) {
        this.panStart = null;
        this.pinchStart = null;
        this.canvas.classList.remove('dragging');
        this.emitViewChange();
      } else {
        const [remaining] = this.pointers.values();
        this.panStart = { x: remaining.x, y: remaining.y, view: { ...this.view } };
        this.pinchStart = null;
      }
    }

    handleCanvasKeydown(event) {
      const actions = {
        '+': () => this.zoom(0.8),
        '=': () => this.zoom(0.8),
        '-': () => this.zoom(1.25),
        '0': () => this.resetView(),
        ArrowLeft: () => this.panBy(-0.1, 0),
        ArrowRight: () => this.panBy(0.1, 0),
        ArrowUp: () => this.panBy(0, 0.1),
        ArrowDown: () => this.panBy(0, -0.1),
      };
      if (actions[event.key]) {
        event.preventDefault();
        actions[event.key]();
      }
    }

    panBy(xFraction, yFraction) {
      const deltaX = (this.view.xMax - this.view.xMin) * xFraction;
      const deltaY = (this.view.yMax - this.view.yMin) * yFraction;
      this.setView({
        xMin: this.view.xMin + deltaX,
        xMax: this.view.xMax + deltaX,
        yMin: this.view.yMin + deltaY,
        yMax: this.view.yMax + deltaY,
      });
    }

    formatCoordinate(value) {
      if (Math.abs(value) >= 1e5 || (Math.abs(value) < 1e-3 && value !== 0)) {
        return value.toExponential(3);
      }
      return Number(value.toFixed(4)).toString();
    }
  }

  FunctionGrapherElement.compile = compileExpression;
  FunctionGrapherElement.parse = parseExpression;

  if (global.customElements && !global.customElements.get('function-grapher')) {
    global.customElements.define('function-grapher', FunctionGrapherElement);
  }

  const transformations = Object.freeze({
    parseDescription: parseTransformDescription,
    describeToMatrix,
    normalizeMatrix,
    rotationMatrix,
    determinant,
    transformPoint,
    presets: MATRIX_PRESETS,
  });
  FunctionGrapherElement.transformations = transformations;

  const api = Object.freeze({
    Element: FunctionGrapherElement,
    ExpressionError,
    parse: parseExpression,
    compile: compileExpression,
    functions: Object.keys(FUNCTION_DEFS),
    transformations,
  });
  global.FunctionGrapher = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
