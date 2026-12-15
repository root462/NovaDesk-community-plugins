// src/index.ts
import path6 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

// src/bridge.ts
import { mkdir as mkdir2 } from "node:fs/promises";
import path5 from "node:path";

// src/connections.ts
import { realpath as realpath2 } from "node:fs/promises";
import path3 from "node:path";

// src/discovery.ts
import { createHash } from "node:crypto";
import { access, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// node_modules/jsonc-parser/lib/esm/impl/scanner.js
function createScanner(text, ignoreTrivia = false) {
  const len = text.length;
  let pos = 0, value = "", tokenOffset = 0, token = 16, lineNumber = 0, lineStartOffset = 0, tokenLineStartOffset = 0, prevTokenLineStartOffset = 0, scanError = 0;
  function scanHexDigits(count, exact) {
    let digits = 0;
    let value2 = 0;
    while (digits < count || !exact) {
      let ch = text.charCodeAt(pos);
      if (ch >= 48 && ch <= 57) {
        value2 = value2 * 16 + ch - 48;
      } else if (ch >= 65 && ch <= 70) {
        value2 = value2 * 16 + ch - 65 + 10;
      } else if (ch >= 97 && ch <= 102) {
        value2 = value2 * 16 + ch - 97 + 10;
      } else {
        break;
      }
      pos++;
      digits++;
    }
    if (digits < count) {
      value2 = -1;
    }
    return value2;
  }
  function setPosition(newPosition) {
    pos = newPosition;
    value = "";
    tokenOffset = 0;
    token = 16;
    scanError = 0;
  }
  function scanNumber() {
    let start2 = pos;
    if (text.charCodeAt(pos) === 48) {
      pos++;
    } else {
      pos++;
      while (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
      }
    }
    if (pos < text.length && text.charCodeAt(pos) === 46) {
      pos++;
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
      } else {
        scanError = 3;
        return text.substring(start2, pos);
      }
    }
    let end = pos;
    if (pos < text.length && (text.charCodeAt(pos) === 69 || text.charCodeAt(pos) === 101)) {
      pos++;
      if (pos < text.length && text.charCodeAt(pos) === 43 || text.charCodeAt(pos) === 45) {
        pos++;
      }
      if (pos < text.length && isDigit(text.charCodeAt(pos))) {
        pos++;
        while (pos < text.length && isDigit(text.charCodeAt(pos))) {
          pos++;
        }
        end = pos;
      } else {
        scanError = 3;
      }
    }
    return text.substring(start2, end);
  }
  function scanString() {
    let result = "", start2 = pos;
    while (true) {
      if (pos >= len) {
        result += text.substring(start2, pos);
        scanError = 2;
        break;
      }
      const ch = text.charCodeAt(pos);
      if (ch === 34) {
        result += text.substring(start2, pos);
        pos++;
        break;
      }
      if (ch === 92) {
        result += text.substring(start2, pos);
        pos++;
        if (pos >= len) {
          scanError = 2;
          break;
        }
        const ch2 = text.charCodeAt(pos++);
        switch (ch2) {
          case 34:
            result += '"';
            break;
          case 92:
            result += "\\";
            break;
          case 47:
            result += "/";
            break;
          case 98:
            result += "\b";
            break;
          case 102:
            result += "\f";
            break;
          case 110:
            result += "\n";
            break;
          case 114:
            result += "\r";
            break;
          case 116:
            result += "	";
            break;
          case 117:
            const ch3 = scanHexDigits(4, true);
            if (ch3 >= 0) {
              result += String.fromCharCode(ch3);
            } else {
              scanError = 4;
            }
            break;
          default:
            scanError = 5;
        }
        start2 = pos;
        continue;
      }
      if (ch >= 0 && ch <= 31) {
        if (isLineBreak(ch)) {
          result += text.substring(start2, pos);
          scanError = 2;
          break;
        } else {
          scanError = 6;
        }
      }
      pos++;
    }
    return result;
  }
  function scanNext() {
    value = "";
    scanError = 0;
    tokenOffset = pos;
    lineStartOffset = lineNumber;
    prevTokenLineStartOffset = tokenLineStartOffset;
    if (pos >= len) {
      tokenOffset = len;
      return token = 17;
    }
    let code = text.charCodeAt(pos);
    if (isWhiteSpace(code)) {
      do {
        pos++;
        value += String.fromCharCode(code);
        code = text.charCodeAt(pos);
      } while (isWhiteSpace(code));
      return token = 15;
    }
    if (isLineBreak(code)) {
      pos++;
      value += String.fromCharCode(code);
      if (code === 13 && text.charCodeAt(pos) === 10) {
        pos++;
        value += "\n";
      }
      lineNumber++;
      tokenLineStartOffset = pos;
      return token = 14;
    }
    switch (code) {
      // tokens: []{}:,
      case 123:
        pos++;
        return token = 1;
      case 125:
        pos++;
        return token = 2;
      case 91:
        pos++;
        return token = 3;
      case 93:
        pos++;
        return token = 4;
      case 58:
        pos++;
        return token = 6;
      case 44:
        pos++;
        return token = 5;
      // strings
      case 34:
        pos++;
        value = scanString();
        return token = 10;
      // comments
      case 47:
        const start2 = pos - 1;
        if (text.charCodeAt(pos + 1) === 47) {
          pos += 2;
          while (pos < len) {
            if (isLineBreak(text.charCodeAt(pos))) {
              break;
            }
            pos++;
          }
          value = text.substring(start2, pos);
          return token = 12;
        }
        if (text.charCodeAt(pos + 1) === 42) {
          pos += 2;
          const safeLength = len - 1;
          let commentClosed = false;
          while (pos < safeLength) {
            const ch = text.charCodeAt(pos);
            if (ch === 42 && text.charCodeAt(pos + 1) === 47) {
              pos += 2;
              commentClosed = true;
              break;
            }
            pos++;
            if (isLineBreak(ch)) {
              if (ch === 13 && text.charCodeAt(pos) === 10) {
                pos++;
              }
              lineNumber++;
              tokenLineStartOffset = pos;
            }
          }
          if (!commentClosed) {
            pos++;
            scanError = 1;
          }
          value = text.substring(start2, pos);
          return token = 13;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
      // numbers
      case 45:
        value += String.fromCharCode(code);
        pos++;
        if (pos === len || !isDigit(text.charCodeAt(pos))) {
          return token = 16;
        }
      // found a minus, followed by a number so
      // we fall through to proceed with scanning
      // numbers
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        value += scanNumber();
        return token = 11;
      // literals and unknown symbols
      default:
        while (pos < len && isUnknownContentCharacter(code)) {
          pos++;
          code = text.charCodeAt(pos);
        }
        if (tokenOffset !== pos) {
          value = text.substring(tokenOffset, pos);
          switch (value) {
            case "true":
              return token = 8;
            case "false":
              return token = 9;
            case "null":
              return token = 7;
          }
          return token = 16;
        }
        value += String.fromCharCode(code);
        pos++;
        return token = 16;
    }
  }
  function isUnknownContentCharacter(code) {
    if (isWhiteSpace(code) || isLineBreak(code)) {
      return false;
    }
    switch (code) {
      case 125:
      case 93:
      case 123:
      case 91:
      case 34:
      case 58:
      case 44:
      case 47:
        return false;
    }
    return true;
  }
  function scanNextNonTrivia() {
    let result;
    do {
      result = scanNext();
    } while (result >= 12 && result <= 15);
    return result;
  }
  return {
    setPosition,
    getPosition: () => pos,
    scan: ignoreTrivia ? scanNextNonTrivia : scanNext,
    getToken: () => token,
    getTokenValue: () => value,
    getTokenOffset: () => tokenOffset,
    getTokenLength: () => pos - tokenOffset,
    getTokenStartLine: () => lineStartOffset,
    getTokenStartCharacter: () => tokenOffset - prevTokenLineStartOffset,
    getTokenError: () => scanError
  };
}
function isWhiteSpace(ch) {
  return ch === 32 || ch === 9;
}
function isLineBreak(ch) {
  return ch === 10 || ch === 13;
}
function isDigit(ch) {
  return ch >= 48 && ch <= 57;
}
var CharacterCodes;
(function(CharacterCodes2) {
  CharacterCodes2[CharacterCodes2["lineFeed"] = 10] = "lineFeed";
  CharacterCodes2[CharacterCodes2["carriageReturn"] = 13] = "carriageReturn";
  CharacterCodes2[CharacterCodes2["space"] = 32] = "space";
  CharacterCodes2[CharacterCodes2["_0"] = 48] = "_0";
  CharacterCodes2[CharacterCodes2["_1"] = 49] = "_1";
  CharacterCodes2[CharacterCodes2["_2"] = 50] = "_2";
  CharacterCodes2[CharacterCodes2["_3"] = 51] = "_3";
  CharacterCodes2[CharacterCodes2["_4"] = 52] = "_4";
  CharacterCodes2[CharacterCodes2["_5"] = 53] = "_5";
  CharacterCodes2[CharacterCodes2["_6"] = 54] = "_6";
  CharacterCodes2[CharacterCodes2["_7"] = 55] = "_7";
  CharacterCodes2[CharacterCodes2["_8"] = 56] = "_8";
  CharacterCodes2[CharacterCodes2["_9"] = 57] = "_9";
  CharacterCodes2[CharacterCodes2["a"] = 97] = "a";
  CharacterCodes2[CharacterCodes2["b"] = 98] = "b";
  CharacterCodes2[CharacterCodes2["c"] = 99] = "c";
  CharacterCodes2[CharacterCodes2["d"] = 100] = "d";
  CharacterCodes2[CharacterCodes2["e"] = 101] = "e";
  CharacterCodes2[CharacterCodes2["f"] = 102] = "f";
  CharacterCodes2[CharacterCodes2["g"] = 103] = "g";
  CharacterCodes2[CharacterCodes2["h"] = 104] = "h";
  CharacterCodes2[CharacterCodes2["i"] = 105] = "i";
  CharacterCodes2[CharacterCodes2["j"] = 106] = "j";
  CharacterCodes2[CharacterCodes2["k"] = 107] = "k";
  CharacterCodes2[CharacterCodes2["l"] = 108] = "l";
  CharacterCodes2[CharacterCodes2["m"] = 109] = "m";
  CharacterCodes2[CharacterCodes2["n"] = 110] = "n";
  CharacterCodes2[CharacterCodes2["o"] = 111] = "o";
  CharacterCodes2[CharacterCodes2["p"] = 112] = "p";
  CharacterCodes2[CharacterCodes2["q"] = 113] = "q";
  CharacterCodes2[CharacterCodes2["r"] = 114] = "r";
  CharacterCodes2[CharacterCodes2["s"] = 115] = "s";
  CharacterCodes2[CharacterCodes2["t"] = 116] = "t";
  CharacterCodes2[CharacterCodes2["u"] = 117] = "u";
  CharacterCodes2[CharacterCodes2["v"] = 118] = "v";
  CharacterCodes2[CharacterCodes2["w"] = 119] = "w";
  CharacterCodes2[CharacterCodes2["x"] = 120] = "x";
  CharacterCodes2[CharacterCodes2["y"] = 121] = "y";
  CharacterCodes2[CharacterCodes2["z"] = 122] = "z";
  CharacterCodes2[CharacterCodes2["A"] = 65] = "A";
  CharacterCodes2[CharacterCodes2["B"] = 66] = "B";
  CharacterCodes2[CharacterCodes2["C"] = 67] = "C";
  CharacterCodes2[CharacterCodes2["D"] = 68] = "D";
  CharacterCodes2[CharacterCodes2["E"] = 69] = "E";
  CharacterCodes2[CharacterCodes2["F"] = 70] = "F";
  CharacterCodes2[CharacterCodes2["G"] = 71] = "G";
  CharacterCodes2[CharacterCodes2["H"] = 72] = "H";
  CharacterCodes2[CharacterCodes2["I"] = 73] = "I";
  CharacterCodes2[CharacterCodes2["J"] = 74] = "J";
  CharacterCodes2[CharacterCodes2["K"] = 75] = "K";
  CharacterCodes2[CharacterCodes2["L"] = 76] = "L";
  CharacterCodes2[CharacterCodes2["M"] = 77] = "M";
  CharacterCodes2[CharacterCodes2["N"] = 78] = "N";
  CharacterCodes2[CharacterCodes2["O"] = 79] = "O";
  CharacterCodes2[CharacterCodes2["P"] = 80] = "P";
  CharacterCodes2[CharacterCodes2["Q"] = 81] = "Q";
  CharacterCodes2[CharacterCodes2["R"] = 82] = "R";
  CharacterCodes2[CharacterCodes2["S"] = 83] = "S";
  CharacterCodes2[CharacterCodes2["T"] = 84] = "T";
  CharacterCodes2[CharacterCodes2["U"] = 85] = "U";
  CharacterCodes2[CharacterCodes2["V"] = 86] = "V";
  CharacterCodes2[CharacterCodes2["W"] = 87] = "W";
  CharacterCodes2[CharacterCodes2["X"] = 88] = "X";
  CharacterCodes2[CharacterCodes2["Y"] = 89] = "Y";
  CharacterCodes2[CharacterCodes2["Z"] = 90] = "Z";
  CharacterCodes2[CharacterCodes2["asterisk"] = 42] = "asterisk";
  CharacterCodes2[CharacterCodes2["backslash"] = 92] = "backslash";
  CharacterCodes2[CharacterCodes2["closeBrace"] = 125] = "closeBrace";
  CharacterCodes2[CharacterCodes2["closeBracket"] = 93] = "closeBracket";
  CharacterCodes2[CharacterCodes2["colon"] = 58] = "colon";
  CharacterCodes2[CharacterCodes2["comma"] = 44] = "comma";
  CharacterCodes2[CharacterCodes2["dot"] = 46] = "dot";
  CharacterCodes2[CharacterCodes2["doubleQuote"] = 34] = "doubleQuote";
  CharacterCodes2[CharacterCodes2["minus"] = 45] = "minus";
  CharacterCodes2[CharacterCodes2["openBrace"] = 123] = "openBrace";
  CharacterCodes2[CharacterCodes2["openBracket"] = 91] = "openBracket";
  CharacterCodes2[CharacterCodes2["plus"] = 43] = "plus";
  CharacterCodes2[CharacterCodes2["slash"] = 47] = "slash";
  CharacterCodes2[CharacterCodes2["formFeed"] = 12] = "formFeed";
  CharacterCodes2[CharacterCodes2["tab"] = 9] = "tab";
})(CharacterCodes || (CharacterCodes = {}));

// node_modules/jsonc-parser/lib/esm/impl/string-intern.js
var cachedSpaces = new Array(20).fill(0).map((_, index) => {
  return " ".repeat(index);
});
var maxCachedValues = 200;
var cachedBreakLinesWithSpaces = {
  " ": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + " ".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + " ".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + " ".repeat(index);
    })
  },
  "	": {
    "\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\n" + "	".repeat(index);
    }),
    "\r": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r" + "	".repeat(index);
    }),
    "\r\n": new Array(maxCachedValues).fill(0).map((_, index) => {
      return "\r\n" + "	".repeat(index);
    })
  }
};
var supportedEols = ["\n", "\r", "\r\n"];

// node_modules/jsonc-parser/lib/esm/impl/format.js
function format(documentText, range, options) {
  let initialIndentLevel;
  let formatText;
  let formatTextStart;
  let rangeStart;
  let rangeEnd;
  if (range) {
    rangeStart = range.offset;
    rangeEnd = rangeStart + range.length;
    formatTextStart = rangeStart;
    while (formatTextStart > 0 && !isEOL(documentText, formatTextStart - 1)) {
      formatTextStart--;
    }
    let endOffset = rangeEnd;
    while (endOffset < documentText.length && !isEOL(documentText, endOffset)) {
      endOffset++;
    }
    formatText = documentText.substring(formatTextStart, endOffset);
    initialIndentLevel = computeIndentLevel(formatText, options);
  } else {
    formatText = documentText;
    initialIndentLevel = 0;
    formatTextStart = 0;
    rangeStart = 0;
    rangeEnd = documentText.length;
  }
  const eol = getEOL(options, documentText);
  const eolFastPathSupported = supportedEols.includes(eol);
  let numberLineBreaks = 0;
  let indentLevel = 0;
  let indentValue;
  if (options.insertSpaces) {
    indentValue = cachedSpaces[options.tabSize || 4] ?? repeat(cachedSpaces[1], options.tabSize || 4);
  } else {
    indentValue = "	";
  }
  const indentType = indentValue === "	" ? "	" : " ";
  let scanner = createScanner(formatText, false);
  let hasError = false;
  function newLinesAndIndent() {
    if (numberLineBreaks > 1) {
      return repeat(eol, numberLineBreaks) + repeat(indentValue, initialIndentLevel + indentLevel);
    }
    const amountOfSpaces = indentValue.length * (initialIndentLevel + indentLevel);
    if (!eolFastPathSupported || amountOfSpaces > cachedBreakLinesWithSpaces[indentType][eol].length) {
      return eol + repeat(indentValue, initialIndentLevel + indentLevel);
    }
    if (amountOfSpaces <= 0) {
      return eol;
    }
    return cachedBreakLinesWithSpaces[indentType][eol][amountOfSpaces];
  }
  function scanNext() {
    let token = scanner.scan();
    numberLineBreaks = 0;
    while (token === 15 || token === 14) {
      if (token === 14 && options.keepLines) {
        numberLineBreaks += 1;
      } else if (token === 14) {
        numberLineBreaks = 1;
      }
      token = scanner.scan();
    }
    hasError = token === 16 || scanner.getTokenError() !== 0;
    return token;
  }
  const editOperations = [];
  function addEdit(text, startOffset, endOffset) {
    if (!hasError && (!range || startOffset < rangeEnd && endOffset > rangeStart) && documentText.substring(startOffset, endOffset) !== text) {
      editOperations.push({ offset: startOffset, length: endOffset - startOffset, content: text });
    }
  }
  let firstToken = scanNext();
  if (options.keepLines && numberLineBreaks > 0) {
    addEdit(repeat(eol, numberLineBreaks), 0, 0);
  }
  if (firstToken !== 17) {
    let firstTokenStart = scanner.getTokenOffset() + formatTextStart;
    let initialIndent = indentValue.length * initialIndentLevel < 20 && options.insertSpaces ? cachedSpaces[indentValue.length * initialIndentLevel] : repeat(indentValue, initialIndentLevel);
    addEdit(initialIndent, formatTextStart, firstTokenStart);
  }
  while (firstToken !== 17) {
    let firstTokenEnd = scanner.getTokenOffset() + scanner.getTokenLength() + formatTextStart;
    let secondToken = scanNext();
    let replaceContent = "";
    let needsLineBreak = false;
    while (numberLineBreaks === 0 && (secondToken === 12 || secondToken === 13)) {
      let commentTokenStart = scanner.getTokenOffset() + formatTextStart;
      addEdit(cachedSpaces[1], firstTokenEnd, commentTokenStart);
      firstTokenEnd = scanner.getTokenOffset() + scanner.getTokenLength() + formatTextStart;
      needsLineBreak = secondToken === 12;
      replaceContent = needsLineBreak ? newLinesAndIndent() : "";
      secondToken = scanNext();
    }
    if (secondToken === 2) {
      if (firstToken !== 1) {
        indentLevel--;
      }
      ;
      if (options.keepLines && numberLineBreaks > 0 || !options.keepLines && firstToken !== 1) {
        replaceContent = newLinesAndIndent();
      } else if (options.keepLines) {
        replaceContent = cachedSpaces[1];
      }
    } else if (secondToken === 4) {
      if (firstToken !== 3) {
        indentLevel--;
      }
      ;
      if (options.keepLines && numberLineBreaks > 0 || !options.keepLines && firstToken !== 3) {
        replaceContent = newLinesAndIndent();
      } else if (options.keepLines) {
        replaceContent = cachedSpaces[1];
      }
    } else {
      switch (firstToken) {
        case 3:
        case 1:
          indentLevel++;
          if (options.keepLines && numberLineBreaks > 0 || !options.keepLines) {
            replaceContent = newLinesAndIndent();
          } else {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 5:
          if (options.keepLines && numberLineBreaks > 0 || !options.keepLines) {
            replaceContent = newLinesAndIndent();
          } else {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 12:
          replaceContent = newLinesAndIndent();
          break;
        case 13:
          if (numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (!needsLineBreak) {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 6:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (!needsLineBreak) {
            replaceContent = cachedSpaces[1];
          }
          break;
        case 10:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else if (secondToken === 6 && !needsLineBreak) {
            replaceContent = "";
          }
          break;
        case 7:
        case 8:
        case 9:
        case 11:
        case 2:
        case 4:
          if (options.keepLines && numberLineBreaks > 0) {
            replaceContent = newLinesAndIndent();
          } else {
            if ((secondToken === 12 || secondToken === 13) && !needsLineBreak) {
              replaceContent = cachedSpaces[1];
            } else if (secondToken !== 5 && secondToken !== 17) {
              hasError = true;
            }
          }
          break;
        case 16:
          hasError = true;
          break;
      }
      if (numberLineBreaks > 0 && (secondToken === 12 || secondToken === 13)) {
        replaceContent = newLinesAndIndent();
      }
    }
    if (secondToken === 17) {
      if (options.keepLines && numberLineBreaks > 0) {
        replaceContent = newLinesAndIndent();
      } else {
        replaceContent = options.insertFinalNewline ? eol : "";
      }
    }
    const secondTokenStart = scanner.getTokenOffset() + formatTextStart;
    addEdit(replaceContent, firstTokenEnd, secondTokenStart);
    firstToken = secondToken;
  }
  return editOperations;
}
function repeat(s, count) {
  let result = "";
  for (let i = 0; i < count; i++) {
    result += s;
  }
  return result;
}
function computeIndentLevel(content, options) {
  let i = 0;
  let nChars = 0;
  const tabSize = options.tabSize || 4;
  while (i < content.length) {
    let ch = content.charAt(i);
    if (ch === cachedSpaces[1]) {
      nChars++;
    } else if (ch === "	") {
      nChars += tabSize;
    } else {
      break;
    }
    i++;
  }
  return Math.floor(nChars / tabSize);
}
function getEOL(options, text) {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === "\r") {
      if (i + 1 < text.length && text.charAt(i + 1) === "\n") {
        return "\r\n";
      }
      return "\r";
    } else if (ch === "\n") {
      return "\n";
    }
  }
  return options && options.eol || "\n";
}
function isEOL(text, offset) {
  return "\r\n".indexOf(text.charAt(offset)) !== -1;
}

// node_modules/jsonc-parser/lib/esm/impl/parser.js
var ParseOptions;
(function(ParseOptions2) {
  ParseOptions2.DEFAULT = {
    allowTrailingComma: false
  };
})(ParseOptions || (ParseOptions = {}));
function parse(text, errors = [], options = ParseOptions.DEFAULT) {
  let currentProperty = null;
  let currentParent = [];
  const previousParents = [];
  function onValue(value) {
    if (Array.isArray(currentParent)) {
      currentParent.push(value);
    } else if (currentProperty !== null) {
      currentParent[currentProperty] = value;
    }
  }
  const visitor = {
    onObjectBegin: () => {
      const object2 = {};
      onValue(object2);
      previousParents.push(currentParent);
      currentParent = object2;
      currentProperty = null;
    },
    onObjectProperty: (name) => {
      currentProperty = name;
    },
    onObjectEnd: () => {
      currentParent = previousParents.pop();
    },
    onArrayBegin: () => {
      const array = [];
      onValue(array);
      previousParents.push(currentParent);
      currentParent = array;
      currentProperty = null;
    },
    onArrayEnd: () => {
      currentParent = previousParents.pop();
    },
    onLiteralValue: onValue,
    onError: (error, offset, length) => {
      errors.push({ error, offset, length });
    }
  };
  visit(text, visitor, options);
  return currentParent[0];
}
function parseTree(text, errors = [], options = ParseOptions.DEFAULT) {
  let currentParent = { type: "array", offset: -1, length: -1, children: [], parent: void 0 };
  function ensurePropertyComplete(endOffset) {
    if (currentParent.type === "property") {
      currentParent.length = endOffset - currentParent.offset;
      currentParent = currentParent.parent;
    }
  }
  function onValue(valueNode) {
    currentParent.children.push(valueNode);
    return valueNode;
  }
  const visitor = {
    onObjectBegin: (offset) => {
      currentParent = onValue({ type: "object", offset, length: -1, parent: currentParent, children: [] });
    },
    onObjectProperty: (name, offset, length) => {
      currentParent = onValue({ type: "property", offset, length: -1, parent: currentParent, children: [] });
      currentParent.children.push({ type: "string", value: name, offset, length, parent: currentParent });
    },
    onObjectEnd: (offset, length) => {
      ensurePropertyComplete(offset + length);
      currentParent.length = offset + length - currentParent.offset;
      currentParent = currentParent.parent;
      ensurePropertyComplete(offset + length);
    },
    onArrayBegin: (offset, length) => {
      currentParent = onValue({ type: "array", offset, length: -1, parent: currentParent, children: [] });
    },
    onArrayEnd: (offset, length) => {
      currentParent.length = offset + length - currentParent.offset;
      currentParent = currentParent.parent;
      ensurePropertyComplete(offset + length);
    },
    onLiteralValue: (value, offset, length) => {
      onValue({ type: getNodeType(value), offset, length, parent: currentParent, value });
      ensurePropertyComplete(offset + length);
    },
    onSeparator: (sep, offset, length) => {
      if (currentParent.type === "property") {
        if (sep === ":") {
          currentParent.colonOffset = offset;
        } else if (sep === ",") {
          ensurePropertyComplete(offset);
        }
      }
    },
    onError: (error, offset, length) => {
      errors.push({ error, offset, length });
    }
  };
  visit(text, visitor, options);
  const result = currentParent.children[0];
  if (result) {
    delete result.parent;
  }
  return result;
}
function findNodeAtLocation(root, path7) {
  if (!root) {
    return void 0;
  }
  let node = root;
  for (let segment of path7) {
    if (typeof segment === "string") {
      if (node.type !== "object" || !Array.isArray(node.children)) {
        return void 0;
      }
      let found = false;
      for (const propertyNode of node.children) {
        if (Array.isArray(propertyNode.children) && propertyNode.children[0].value === segment && propertyNode.children.length === 2) {
          node = propertyNode.children[1];
          found = true;
          break;
        }
      }
      if (!found) {
        return void 0;
      }
    } else {
      const index = segment;
      if (node.type !== "array" || index < 0 || !Array.isArray(node.children) || index >= node.children.length) {
        return void 0;
      }
      node = node.children[index];
    }
  }
  return node;
}
function visit(text, visitor, options = ParseOptions.DEFAULT) {
  const _scanner = createScanner(text, false);
  const _jsonPath = [];
  let suppressedCallbacks = 0;
  function toNoArgVisit(visitFunction) {
    return visitFunction ? () => suppressedCallbacks === 0 && visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisit(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter()) : () => true;
  }
  function toOneArgVisitWithPath(visitFunction) {
    return visitFunction ? (arg) => suppressedCallbacks === 0 && visitFunction(arg, _scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice()) : () => true;
  }
  function toBeginVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks++;
      } else {
        let cbReturn = visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter(), () => _jsonPath.slice());
        if (cbReturn === false) {
          suppressedCallbacks = 1;
        }
      }
    } : () => true;
  }
  function toEndVisit(visitFunction) {
    return visitFunction ? () => {
      if (suppressedCallbacks > 0) {
        suppressedCallbacks--;
      }
      if (suppressedCallbacks === 0) {
        visitFunction(_scanner.getTokenOffset(), _scanner.getTokenLength(), _scanner.getTokenStartLine(), _scanner.getTokenStartCharacter());
      }
    } : () => true;
  }
  const onObjectBegin = toBeginVisit(visitor.onObjectBegin), onObjectProperty = toOneArgVisitWithPath(visitor.onObjectProperty), onObjectEnd = toEndVisit(visitor.onObjectEnd), onArrayBegin = toBeginVisit(visitor.onArrayBegin), onArrayEnd = toEndVisit(visitor.onArrayEnd), onLiteralValue = toOneArgVisitWithPath(visitor.onLiteralValue), onSeparator = toOneArgVisit(visitor.onSeparator), onComment = toNoArgVisit(visitor.onComment), onError = toOneArgVisit(visitor.onError);
  const disallowComments = options && options.disallowComments;
  const allowTrailingComma = options && options.allowTrailingComma;
  function scanNext() {
    while (true) {
      const token = _scanner.scan();
      switch (_scanner.getTokenError()) {
        case 4:
          handleError(
            14
            /* ParseErrorCode.InvalidUnicode */
          );
          break;
        case 5:
          handleError(
            15
            /* ParseErrorCode.InvalidEscapeCharacter */
          );
          break;
        case 3:
          handleError(
            13
            /* ParseErrorCode.UnexpectedEndOfNumber */
          );
          break;
        case 1:
          if (!disallowComments) {
            handleError(
              11
              /* ParseErrorCode.UnexpectedEndOfComment */
            );
          }
          break;
        case 2:
          handleError(
            12
            /* ParseErrorCode.UnexpectedEndOfString */
          );
          break;
        case 6:
          handleError(
            16
            /* ParseErrorCode.InvalidCharacter */
          );
          break;
      }
      switch (token) {
        case 12:
        case 13:
          if (disallowComments) {
            handleError(
              10
              /* ParseErrorCode.InvalidCommentToken */
            );
          } else {
            onComment();
          }
          break;
        case 16:
          handleError(
            1
            /* ParseErrorCode.InvalidSymbol */
          );
          break;
        case 15:
        case 14:
          break;
        default:
          return token;
      }
    }
  }
  function handleError(error, skipUntilAfter = [], skipUntil = []) {
    onError(error);
    if (skipUntilAfter.length + skipUntil.length > 0) {
      let token = _scanner.getToken();
      while (token !== 17) {
        if (skipUntilAfter.indexOf(token) !== -1) {
          scanNext();
          break;
        } else if (skipUntil.indexOf(token) !== -1) {
          break;
        }
        token = scanNext();
      }
    }
  }
  function parseString(isValue) {
    const value = _scanner.getTokenValue();
    if (isValue) {
      onLiteralValue(value);
    } else {
      onObjectProperty(value);
      _jsonPath.push(value);
    }
    scanNext();
    return true;
  }
  function parseLiteral() {
    switch (_scanner.getToken()) {
      case 11:
        const tokenValue = _scanner.getTokenValue();
        let value = Number(tokenValue);
        if (isNaN(value)) {
          handleError(
            2
            /* ParseErrorCode.InvalidNumberFormat */
          );
          value = 0;
        }
        onLiteralValue(value);
        break;
      case 7:
        onLiteralValue(null);
        break;
      case 8:
        onLiteralValue(true);
        break;
      case 9:
        onLiteralValue(false);
        break;
      default:
        return false;
    }
    scanNext();
    return true;
  }
  function parseProperty() {
    if (_scanner.getToken() !== 10) {
      handleError(3, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
      return false;
    }
    parseString(false);
    if (_scanner.getToken() === 6) {
      onSeparator(":");
      scanNext();
      if (!parseValue()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
    } else {
      handleError(5, [], [
        2,
        5
        /* SyntaxKind.CommaToken */
      ]);
    }
    _jsonPath.pop();
    return true;
  }
  function parseObject() {
    onObjectBegin();
    scanNext();
    let needsComma = false;
    while (_scanner.getToken() !== 2 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 2 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (!parseProperty()) {
        handleError(4, [], [
          2,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onObjectEnd();
    if (_scanner.getToken() !== 2) {
      handleError(7, [
        2
        /* SyntaxKind.CloseBraceToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseArray() {
    onArrayBegin();
    scanNext();
    let isFirstElement = true;
    let needsComma = false;
    while (_scanner.getToken() !== 4 && _scanner.getToken() !== 17) {
      if (_scanner.getToken() === 5) {
        if (!needsComma) {
          handleError(4, [], []);
        }
        onSeparator(",");
        scanNext();
        if (_scanner.getToken() === 4 && allowTrailingComma) {
          break;
        }
      } else if (needsComma) {
        handleError(6, [], []);
      }
      if (isFirstElement) {
        _jsonPath.push(0);
        isFirstElement = false;
      } else {
        _jsonPath[_jsonPath.length - 1]++;
      }
      if (!parseValue()) {
        handleError(4, [], [
          4,
          5
          /* SyntaxKind.CommaToken */
        ]);
      }
      needsComma = true;
    }
    onArrayEnd();
    if (!isFirstElement) {
      _jsonPath.pop();
    }
    if (_scanner.getToken() !== 4) {
      handleError(8, [
        4
        /* SyntaxKind.CloseBracketToken */
      ], []);
    } else {
      scanNext();
    }
    return true;
  }
  function parseValue() {
    switch (_scanner.getToken()) {
      case 3:
        return parseArray();
      case 1:
        return parseObject();
      case 10:
        return parseString(true);
      default:
        return parseLiteral();
    }
  }
  scanNext();
  if (_scanner.getToken() === 17) {
    if (options.allowEmptyContent) {
      return true;
    }
    handleError(4, [], []);
    return false;
  }
  if (!parseValue()) {
    handleError(4, [], []);
    return false;
  }
  if (_scanner.getToken() !== 17) {
    handleError(9, [], []);
  }
  return true;
}
function getNodeType(value) {
  switch (typeof value) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    case "object": {
      if (!value) {
        return "null";
      } else if (Array.isArray(value)) {
        return "array";
      }
      return "object";
    }
    default:
      return "null";
  }
}

// node_modules/jsonc-parser/lib/esm/impl/edit.js
function setProperty(text, originalPath, value, options) {
  const path7 = originalPath.slice();
  const errors = [];
  const root = parseTree(text, errors);
  let parent = void 0;
  let lastSegment = void 0;
  while (path7.length > 0) {
    lastSegment = path7.pop();
    parent = findNodeAtLocation(root, path7);
    if (parent === void 0 && value !== void 0) {
      if (typeof lastSegment === "string") {
        value = { [lastSegment]: value };
      } else {
        value = [value];
      }
    } else {
      break;
    }
  }
  if (!parent) {
    if (value === void 0) {
      throw new Error("Can not delete in empty document");
    }
    return withFormatting(text, { offset: root ? root.offset : 0, length: root ? root.length : 0, content: JSON.stringify(value) }, options);
  } else if (parent.type === "object" && typeof lastSegment === "string" && Array.isArray(parent.children)) {
    const existing = findNodeAtLocation(parent, [lastSegment]);
    if (existing !== void 0) {
      if (value === void 0) {
        if (!existing.parent) {
          throw new Error("Malformed AST");
        }
        const propertyIndex = parent.children.indexOf(existing.parent);
        let removeBegin;
        let removeEnd = existing.parent.offset + existing.parent.length;
        if (propertyIndex > 0) {
          let previous = parent.children[propertyIndex - 1];
          removeBegin = previous.offset + previous.length;
        } else {
          removeBegin = parent.offset + 1;
          if (parent.children.length > 1) {
            let next = parent.children[1];
            removeEnd = next.offset;
          }
        }
        return withFormatting(text, { offset: removeBegin, length: removeEnd - removeBegin, content: "" }, options);
      } else {
        return withFormatting(text, { offset: existing.offset, length: existing.length, content: JSON.stringify(value) }, options);
      }
    } else {
      if (value === void 0) {
        return [];
      }
      const newProperty = `${JSON.stringify(lastSegment)}: ${JSON.stringify(value)}`;
      const index = options.getInsertionIndex ? options.getInsertionIndex(parent.children.map((p) => p.children[0].value)) : parent.children.length;
      let edit;
      if (index > 0) {
        let previous = parent.children[index - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      } else if (parent.children.length === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty };
      } else {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty + "," };
      }
      return withFormatting(text, edit, options);
    }
  } else if (parent.type === "array" && typeof lastSegment === "number" && Array.isArray(parent.children)) {
    const insertIndex = lastSegment;
    if (insertIndex === -1) {
      const newProperty = `${JSON.stringify(value)}`;
      let edit;
      if (parent.children.length === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: newProperty };
      } else {
        const previous = parent.children[parent.children.length - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      }
      return withFormatting(text, edit, options);
    } else if (value === void 0 && parent.children.length >= 0) {
      const removalIndex = lastSegment;
      const toRemove = parent.children[removalIndex];
      let edit;
      if (parent.children.length === 1) {
        edit = { offset: parent.offset + 1, length: parent.length - 2, content: "" };
      } else if (parent.children.length - 1 === removalIndex) {
        let previous = parent.children[removalIndex - 1];
        let offset = previous.offset + previous.length;
        let parentEndOffset = parent.offset + parent.length;
        edit = { offset, length: parentEndOffset - 2 - offset, content: "" };
      } else {
        edit = { offset: toRemove.offset, length: parent.children[removalIndex + 1].offset - toRemove.offset, content: "" };
      }
      return withFormatting(text, edit, options);
    } else if (value !== void 0) {
      let edit;
      const newProperty = `${JSON.stringify(value)}`;
      if (!options.isArrayInsertion && parent.children.length > lastSegment) {
        const toModify = parent.children[lastSegment];
        edit = { offset: toModify.offset, length: toModify.length, content: newProperty };
      } else if (parent.children.length === 0 || lastSegment === 0) {
        edit = { offset: parent.offset + 1, length: 0, content: parent.children.length === 0 ? newProperty : newProperty + "," };
      } else {
        const index = lastSegment > parent.children.length ? parent.children.length : lastSegment;
        const previous = parent.children[index - 1];
        edit = { offset: previous.offset + previous.length, length: 0, content: "," + newProperty };
      }
      return withFormatting(text, edit, options);
    } else {
      throw new Error(`Can not ${value === void 0 ? "remove" : options.isArrayInsertion ? "insert" : "modify"} Array index ${insertIndex} as length is not sufficient`);
    }
  } else {
    throw new Error(`Can not add ${typeof lastSegment !== "number" ? "index" : "property"} to parent of type ${parent.type}`);
  }
}
function withFormatting(text, edit, options) {
  if (!options.formattingOptions) {
    return [edit];
  }
  let newText = applyEdit(text, edit);
  let begin = edit.offset;
  let end = edit.offset + edit.content.length;
  if (edit.length === 0 || edit.content.length === 0) {
    while (begin > 0 && !isEOL(newText, begin - 1)) {
      begin--;
    }
    while (end < newText.length && !isEOL(newText, end)) {
      end++;
    }
  }
  const edits = format(newText, { offset: begin, length: end - begin }, { ...options.formattingOptions, keepLines: false });
  for (let i = edits.length - 1; i >= 0; i--) {
    const edit2 = edits[i];
    newText = applyEdit(newText, edit2);
    begin = Math.min(begin, edit2.offset);
    end = Math.max(end, edit2.offset + edit2.length);
    end += edit2.content.length - edit2.length;
  }
  const editLength = text.length - (newText.length - end) - begin;
  return [{ offset: begin, length: editLength, content: newText.substring(begin, end) }];
}
function applyEdit(text, edit) {
  return text.substring(0, edit.offset) + edit.content + text.substring(edit.offset + edit.length);
}

// node_modules/jsonc-parser/lib/esm/main.js
var ScanError;
(function(ScanError2) {
  ScanError2[ScanError2["None"] = 0] = "None";
  ScanError2[ScanError2["UnexpectedEndOfComment"] = 1] = "UnexpectedEndOfComment";
  ScanError2[ScanError2["UnexpectedEndOfString"] = 2] = "UnexpectedEndOfString";
  ScanError2[ScanError2["UnexpectedEndOfNumber"] = 3] = "UnexpectedEndOfNumber";
  ScanError2[ScanError2["InvalidUnicode"] = 4] = "InvalidUnicode";
  ScanError2[ScanError2["InvalidEscapeCharacter"] = 5] = "InvalidEscapeCharacter";
  ScanError2[ScanError2["InvalidCharacter"] = 6] = "InvalidCharacter";
})(ScanError || (ScanError = {}));
var SyntaxKind;
(function(SyntaxKind2) {
  SyntaxKind2[SyntaxKind2["OpenBraceToken"] = 1] = "OpenBraceToken";
  SyntaxKind2[SyntaxKind2["CloseBraceToken"] = 2] = "CloseBraceToken";
  SyntaxKind2[SyntaxKind2["OpenBracketToken"] = 3] = "OpenBracketToken";
  SyntaxKind2[SyntaxKind2["CloseBracketToken"] = 4] = "CloseBracketToken";
  SyntaxKind2[SyntaxKind2["CommaToken"] = 5] = "CommaToken";
  SyntaxKind2[SyntaxKind2["ColonToken"] = 6] = "ColonToken";
  SyntaxKind2[SyntaxKind2["NullKeyword"] = 7] = "NullKeyword";
  SyntaxKind2[SyntaxKind2["TrueKeyword"] = 8] = "TrueKeyword";
  SyntaxKind2[SyntaxKind2["FalseKeyword"] = 9] = "FalseKeyword";
  SyntaxKind2[SyntaxKind2["StringLiteral"] = 10] = "StringLiteral";
  SyntaxKind2[SyntaxKind2["NumericLiteral"] = 11] = "NumericLiteral";
  SyntaxKind2[SyntaxKind2["LineCommentTrivia"] = 12] = "LineCommentTrivia";
  SyntaxKind2[SyntaxKind2["BlockCommentTrivia"] = 13] = "BlockCommentTrivia";
  SyntaxKind2[SyntaxKind2["LineBreakTrivia"] = 14] = "LineBreakTrivia";
  SyntaxKind2[SyntaxKind2["Trivia"] = 15] = "Trivia";
  SyntaxKind2[SyntaxKind2["Unknown"] = 16] = "Unknown";
  SyntaxKind2[SyntaxKind2["EOF"] = 17] = "EOF";
})(SyntaxKind || (SyntaxKind = {}));
var parse2 = parse;
var ParseErrorCode;
(function(ParseErrorCode2) {
  ParseErrorCode2[ParseErrorCode2["InvalidSymbol"] = 1] = "InvalidSymbol";
  ParseErrorCode2[ParseErrorCode2["InvalidNumberFormat"] = 2] = "InvalidNumberFormat";
  ParseErrorCode2[ParseErrorCode2["PropertyNameExpected"] = 3] = "PropertyNameExpected";
  ParseErrorCode2[ParseErrorCode2["ValueExpected"] = 4] = "ValueExpected";
  ParseErrorCode2[ParseErrorCode2["ColonExpected"] = 5] = "ColonExpected";
  ParseErrorCode2[ParseErrorCode2["CommaExpected"] = 6] = "CommaExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBraceExpected"] = 7] = "CloseBraceExpected";
  ParseErrorCode2[ParseErrorCode2["CloseBracketExpected"] = 8] = "CloseBracketExpected";
  ParseErrorCode2[ParseErrorCode2["EndOfFileExpected"] = 9] = "EndOfFileExpected";
  ParseErrorCode2[ParseErrorCode2["InvalidCommentToken"] = 10] = "InvalidCommentToken";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfComment"] = 11] = "UnexpectedEndOfComment";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfString"] = 12] = "UnexpectedEndOfString";
  ParseErrorCode2[ParseErrorCode2["UnexpectedEndOfNumber"] = 13] = "UnexpectedEndOfNumber";
  ParseErrorCode2[ParseErrorCode2["InvalidUnicode"] = 14] = "InvalidUnicode";
  ParseErrorCode2[ParseErrorCode2["InvalidEscapeCharacter"] = 15] = "InvalidEscapeCharacter";
  ParseErrorCode2[ParseErrorCode2["InvalidCharacter"] = 16] = "InvalidCharacter";
})(ParseErrorCode || (ParseErrorCode = {}));
function modify(text, path7, value, options) {
  return setProperty(text, path7, value, options);
}
function applyEdits(text, edits) {
  let sortedEdits = edits.slice(0).sort((a, b) => {
    const diff = a.offset - b.offset;
    if (diff === 0) {
      return a.length - b.length;
    }
    return diff;
  });
  let lastModifiedOffset = text.length;
  for (let i = sortedEdits.length - 1; i >= 0; i--) {
    let e = sortedEdits[i];
    if (e.offset + e.length <= lastModifiedOffset) {
      text = applyEdit(text, e);
    } else {
      throw new Error("Overlapping edit");
    }
    lastModifiedOffset = e.offset;
  }
  return text;
}

// src/json.ts
import { isDeepStrictEqual } from "node:util";
var UserError = class extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
  status;
};
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function parseConfig(text, label, options) {
  const errors = [];
  const value = parse2(text.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true, ...options });
  if (errors.length) throw new UserError(`${label} \u5B58\u5728 JSONC \u8BED\u6CD5\u9519\u8BEF\uFF0C\u8BF7\u5148\u5728 PinK \u4E2D\u4FEE\u590D`, 409);
  return value;
}
function editJson(text, path7, value) {
  const prefix = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  text = text.slice(prefix.length);
  const indent = text.match(/\n([\t ]+)\S/)?.[1];
  return prefix + applyEdits(text, modify(text, path7, value, {
    formattingOptions: {
      insertSpaces: !indent?.includes("	"),
      tabSize: indent?.length || 2,
      eol: text.includes("\r\n") ? "\r\n" : "\n"
    }
  }));
}
var equal = isDeepStrictEqual;
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/discovery.ts
function defaultRoots(options) {
  const { platform, home, env } = options;
  const platformPath = platform === "win32" ? path.win32 : path.posix;
  let appData;
  if (platform === "win32") {
    appData = env.APPDATA || platformPath.join(home, "AppData", "Roaming");
  } else if (platform === "darwin") {
    appData = platformPath.join(home, "Library", "Application Support");
  } else {
    appData = env.XDG_CONFIG_HOME || platformPath.join(home, ".config");
  }
  return [
    platformPath.join(appData, "PinK"),
    platformPath.join(appData, "pink-dev"),
    platformPath.join(home, ".pink-dev")
  ];
}
async function hasUserDirectory(root) {
  try {
    return (await stat(path.join(root, "User"))).isDirectory();
  } catch (error) {
    const { code } = error;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}
async function findDefaultRoots(options) {
  const roots = /* @__PURE__ */ new Set();
  for (const root of defaultRoots(options)) {
    if (await hasUserDirectory(root)) roots.add(await canonicalRoot(root));
  }
  return [...roots];
}
function instanceId(root) {
  const canonical = process.platform === "win32" ? root.toLowerCase() : root;
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}
async function canonicalRoot(input) {
  const expanded = input.startsWith("~/") ? path.join(os.homedir(), input.slice(2)) : input;
  if (!path.isAbsolute(expanded)) throw new UserError("\u8BF7\u8F93\u5165 PinK \u6570\u636E\u76EE\u5F55\u7684\u7EDD\u5BF9\u8DEF\u5F84");
  let root = await realpath(expanded).catch(() => {
    throw new UserError("\u6570\u636E\u76EE\u5F55\u4E0D\u5B58\u5728");
  });
  if (path.basename(root) === "User") root = path.dirname(root);
  if (!await hasUserDirectory(root)) {
    throw new UserError("\u8BE5\u76EE\u5F55\u4E0B\u6CA1\u6709 User \u6587\u4EF6\u5939\uFF0C\u8BF7\u9009\u62E9 PinK \u7684\u7528\u6237\u6570\u636E\u76EE\u5F55");
  }
  return root;
}
function profileLocation(userDir, location) {
  let candidate;
  if (typeof location === "string") {
    if (location.startsWith("file:")) {
      candidate = fileURLToPath(location);
    } else if (path.isAbsolute(location)) {
      candidate = location;
    } else {
      candidate = path.join(userDir, "profiles", location);
    }
  } else if (object(location)) {
    if (typeof location.scheme === "string" && location.scheme !== "file") return;
    if (typeof location.fsPath === "string") {
      candidate = location.fsPath;
    } else if (typeof location.path === "string") {
      candidate = location.path;
      if (process.platform === "win32" && /^\/[a-z]:/i.test(candidate)) candidate = candidate.slice(1);
    } else {
      return;
    }
  } else {
    return;
  }
  const base = path.join(userDir, "profiles");
  const relative = path.relative(base, path.resolve(candidate));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return;
  return path.resolve(candidate);
}
async function inspectInstance(root) {
  const userDir = path.join(root, "User");
  const profiles = [{
    id: "default",
    name: "\u9ED8\u8BA4 Profile",
    modelsPath: path.join(userDir, "chatLanguageModels.json"),
    settingsPath: path.join(userDir, "settings.json"),
    mcpPath: path.join(userDir, "mcp.json"),
    inheritsModels: false
  }];
  const instance = { id: instanceId(root), root, name: "PinK", profiles };
  try {
    const file = path.join(userDir, "globalStorage", "storage.json");
    const content = await readFile(file, "utf8").catch((error) => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    });
    const storage = parseConfig(content, "Profile \u767B\u8BB0\u4FE1\u606F");
    const entries = object(storage) && Array.isArray(storage.userDataProfiles) ? storage.userDataProfiles : [];
    for (const entry of entries) {
      if (!object(entry)) continue;
      const directory = profileLocation(userDir, entry.location);
      if (!directory) continue;
      const exists = await access(directory).then(() => true, () => false);
      if (!exists) continue;
      const flags = object(entry.useDefaultFlags) ? entry.useDefaultFlags : {};
      const id = path.basename(directory);
      if (profiles.some((profile) => profile.id === id)) continue;
      profiles.push({
        id,
        name: typeof entry.name === "string" ? entry.name : id,
        modelsPath: path.join(flags.languageModels ? userDir : directory, "chatLanguageModels.json"),
        settingsPath: path.join(flags.settings ? userDir : directory, "settings.json"),
        mcpPath: path.join(flags.mcp ? userDir : directory, "mcp.json"),
        inheritsModels: flags.languageModels === true
      });
    }
  } catch (error) {
    instance.error = errorMessage(error);
  }
  return instance;
}
async function discover(roots) {
  const found = /* @__PURE__ */ new Map();
  for (const candidate of roots) {
    try {
      const root = await canonicalRoot(candidate);
      const instance = await inspectInstance(root);
      found.set(instance.id, instance);
    } catch (error) {
      found.set(instanceId(candidate), {
        id: instanceId(candidate),
        name: "PinK",
        root: candidate,
        profiles: [],
        error: errorMessage(error)
      });
    }
  }
  return [...found.values()];
}

// src/gateway.ts
var GROUP_NAME = "NovaDesk (PinK)";
function tokenLimit(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return fallback;
}
function catalogFromControl(value) {
  if (typeof value.gateway !== "string" || typeof value.key !== "string" || !value.key) {
    throw new UserError("NovaDesk \u8FDE\u63A5\u53C2\u6570\u4E0D\u5B8C\u6574");
  }
  const endpoint = new URL(value.gateway);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new UserError("NovaDesk \u7F51\u5173\u5730\u5740\u65E0\u6548");
  }
  const v1 = value.gateway.replace(/\/+$/, "");
  if (!v1.endsWith("/v1") || !Array.isArray(value.models)) {
    throw new UserError("NovaDesk \u6A21\u578B\u76EE\u5F55\u683C\u5F0F\u65E0\u6548");
  }
  const models = [];
  for (const model of value.models) {
    if (!object(model) || typeof model.id !== "string" || !model.id) continue;
    const context = Math.max(2, tokenLimit(model.context, 128e3));
    models.push({
      id: model.id,
      name: typeof model.name === "string" ? model.name : model.id,
      context,
      output: Math.min(tokenLimit(model.output, 8192), Math.max(1, Math.floor(context / 4))),
      tools: true,
      vision: model.images === true,
      efforts: Array.isArray(model.efforts) ? model.efforts.filter((effort) => typeof effort === "string") : []
    });
  }
  if (!models.length) throw new UserError("NovaDesk \u6682\u65E0\u53EF\u7528\u6A21\u578B");
  return { baseUrl: v1.slice(0, -3), key: value.key, models };
}
function modelGroup(catalog) {
  return {
    name: GROUP_NAME,
    vendor: "customendpoint",
    apiType: "chat-completions",
    models: catalog.models.map((model) => ({
      id: model.id,
      name: model.name,
      url: `${catalog.baseUrl}/v1/chat/completions`,
      toolCalling: model.tools,
      vision: model.vision,
      contextWindow: model.context,
      maxOutputTokens: model.output,
      requestHeaders: { Authorization: `Bearer ${catalog.key ?? "novadesk-pink"}` },
      ...model.efforts.length ? {
        supportsReasoningEffort: model.efforts,
        reasoningEffortFormat: "chat-completions"
      } : {}
    }))
  };
}

// src/store.ts
import { randomUUID } from "node:crypto";
import { mkdir, readFile as readFile2, writeFile, rename, unlink, open, stat as stat2 } from "node:fs/promises";
import path2 from "node:path";
async function readOptional(file) {
  return readFile2(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}
async function replaceFile(file, content) {
  if (content === null) {
    await unlink(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    return;
  }
  await mkdir(path2.dirname(file), { recursive: true, mode: 448 });
  const mode = await stat2(file).then((info) => info.mode & 511, () => 384);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode, flag: "wx" });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => void 0);
  }
}
var emptyState = () => ({ version: 1, roots: [], connections: [] });
var StateStore = class {
  constructor(directory) {
    this.directory = directory;
    this.file = path2.join(directory, "state.json");
    this.journal = path2.join(directory, "pending.json");
    this.lock = path2.join(directory, "operation.lock");
  }
  directory;
  file;
  journal;
  lock;
  async read() {
    const text = await readOptional(this.file);
    if (text === null) return emptyState();
    const value = JSON.parse(text);
    if (!object(value) || value.version !== 1 || !Array.isArray(value.roots) || !value.roots.every((root) => typeof root === "string") || !Array.isArray(value.connections) || !value.connections.every((connection) => object(connection) && typeof connection.id === "string" && typeof connection.root === "string" && Array.isArray(connection.profileIds) && Array.isArray(connection.models) && Array.isArray(connection.defaults) && (connection.imageMcp === void 0 || Array.isArray(connection.imageMcp)))) {
      throw new UserError("\u63D2\u4EF6\u72B6\u6001\u6587\u4EF6\u683C\u5F0F\u65E0\u6548\uFF0C\u5DF2\u505C\u6B62\u5199\u5165\uFF1B\u8BF7\u4FDD\u7559\u72B6\u6001\u76EE\u5F55\u4EE5\u4FBF\u6062\u590D", 409);
    }
    return value;
  }
  /** 串行执行跨进程写入，并在开始前处理上次未完成的事务 */
  async exclusive(operation) {
    await mkdir(this.directory, { recursive: true, mode: 448 });
    let handle;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        handle = await open(this.lock, "wx", 384);
        await handle.writeFile(String(process.pid));
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const pid = Number(await readOptional(this.lock));
        let stale = false;
        if (Number.isInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
          } catch (probe) {
            stale = probe.code === "ESRCH";
          }
        }
        if (stale && attempt === 0) {
          await unlink(this.lock);
        } else {
          throw new UserError("\u53E6\u4E00\u4E2A\u914D\u7F6E\u64CD\u4F5C\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5", 409);
        }
      }
    }
    if (!handle) throw new UserError("\u65E0\u6CD5\u83B7\u53D6\u914D\u7F6E\u9501", 409);
    try {
      await this.recover();
      return await operation();
    } finally {
      await handle.close();
      await unlink(this.lock);
    }
  }
  async rollback(changes) {
    const conflicts = [];
    for (const change of [...changes].reverse()) {
      try {
        const current = await readOptional(change.path);
        if (current === change.before) continue;
        if (current !== change.after) {
          conflicts.push(change.path);
          continue;
        }
        await replaceFile(change.path, change.before);
      } catch {
        conflicts.push(change.path);
      }
    }
    return conflicts;
  }
  async recover() {
    const text = await readOptional(this.journal);
    if (text === null) return;
    const saved = JSON.parse(text);
    if (!object(saved) || !Array.isArray(saved.changes) || !saved.changes.every((change) => object(change) && typeof change.path === "string" && (change.before === null || typeof change.before === "string") && (change.after === null || typeof change.after === "string"))) {
      throw new UserError("\u6062\u590D\u65E5\u5FD7\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u914D\u7F6E\u5199\u5165", 409);
    }
    const changes = saved.changes;
    const written = await Promise.all(changes.map(async (change) => await readOptional(change.path) === change.after));
    const committed = written.every(Boolean);
    if (!committed) {
      const conflicts = await this.rollback(changes);
      if (conflicts.length) {
        throw new UserError(`\u672A\u5B8C\u6210\u4E8B\u52A1\u5305\u542B\u5916\u90E8\u4FEE\u6539\uFF0C\u9700\u624B\u52A8\u6838\u5BF9\u6062\u590D\u65E5\u5FD7\uFF1A${this.journal}`, 409);
      }
    }
    await unlink(this.journal);
  }
  /** 将配置文件和连接状态作为同一个可恢复操作提交 */
  async commit(changes, state) {
    const before = await readOptional(this.file);
    const after = JSON.stringify(state, null, 2) + "\n";
    const effective = [...changes, { path: this.file, before, after }].filter((change) => change.before !== change.after);
    if (!effective.length) return;
    if (new Set(effective.map((change) => change.path)).size !== effective.length) {
      throw new UserError("\u914D\u7F6E\u8DEF\u5F84\u91CD\u590D\uFF0C\u5DF2\u505C\u6B62\u5199\u5165", 409);
    }
    for (const change of effective) {
      if (await readOptional(change.path) !== change.before) {
        throw new UserError("\u914D\u7F6E\u5DF2\u88AB\u5176\u4ED6\u7A0B\u5E8F\u4FEE\u6539\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5", 409);
      }
    }
    await replaceFile(this.journal, JSON.stringify({ version: 1, changes: effective }, null, 2));
    try {
      for (const change of effective) {
        if (await readOptional(change.path) !== change.before) {
          throw new UserError("\u5199\u5165\u671F\u95F4\u914D\u7F6E\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62\u64CD\u4F5C", 409);
        }
        await replaceFile(change.path, change.after);
      }
      await unlink(this.journal);
    } catch (error) {
      const conflicts = await this.rollback(effective);
      if (conflicts.length) {
        throw new UserError(`\u914D\u7F6E\u56DE\u6EDA\u9700\u624B\u52A8\u6838\u5BF9\uFF0C\u8BF7\u4FDD\u7559\u6062\u590D\u65E5\u5FD7\uFF1A${this.journal}`, 409);
      }
      await unlink(this.journal);
      throw error;
    }
  }
};

// src/connections.ts
var IMAGE_MCP_NAME = "novadesk-image";
var IMAGE_MCP_PATH = ["servers", IMAGE_MCP_NAME];
function imageMcpServer(baseUrl, command = "novadesk") {
  return {
    type: "stdio",
    command,
    args: ["mcp", "image"],
    env: { NOVADESK_GATEWAY: baseUrl }
  };
}
async function filePath(file) {
  return realpath2(file).catch(async (error) => {
    if (error.code !== "ENOENT") throw error;
    return path3.join(await realpath2(path3.dirname(file)), path3.basename(file));
  });
}
function groups(content, file) {
  const value = parseConfig(content ?? "[]", file);
  if (!Array.isArray(value) || !value.every(object)) {
    throw new UserError(`${file} \u5FC5\u987B\u662F\u6A21\u578B\u7EC4\u6570\u7EC4`, 409);
  }
  return value;
}
function groupIndex(list) {
  const matches = list.flatMap((group, index) => group.name === GROUP_NAME ? [index] : []);
  if (matches.length > 1) throw new UserError("\u5B58\u5728\u591A\u4E2A\u540C\u540D NovaDesk (PinK) \u6A21\u578B\u7EC4\uFF0C\u8BF7\u5148\u6574\u7406", 409);
  return matches[0] ?? -1;
}
function settings(content, file) {
  const value = parseConfig(content ?? "{}", file);
  if (!object(value)) throw new UserError(`${file} \u5FC5\u987B\u662F\u8BBE\u7F6E\u5BF9\u8C61`, 409);
  return value;
}
function readImageMcp(content, file) {
  const value = parseConfig(content ?? "", file, { allowEmptyContent: true });
  if (value === void 0) return;
  if (!object(value) || Object.hasOwn(value, "servers") && !object(value.servers)) {
    throw new UserError(`${file} \u7684 MCP \u914D\u7F6E\u6216 servers \u5B57\u6BB5\u5FC5\u987B\u662F\u5BF9\u8C61`, 409);
  }
  return object(value.servers) ? value.servers[IMAGE_MCP_NAME] : void 0;
}
function ownsFields(current, previous) {
  return Object.keys(previous).every((key) => equal(current[key], previous[key]));
}
var ConnectionManager = class {
  constructor(store, catalog, options = {}) {
    this.store = store;
    this.catalog = catalog;
    this.options = options;
  }
  store;
  catalog;
  options;
  async initialize() {
    await this.store.exclusive(async () => {
      await this.store.read();
    });
  }
  async instances() {
    const state = await this.store.read();
    return discover([
      ...this.options.configuredRoots ?? [],
      ...state.roots,
      ...state.connections.map((c) => c.root)
    ]);
  }
  async list() {
    const state = await this.store.read();
    return Promise.all(state.connections.map(async (connection) => {
      try {
        for (const managed of connection.models) {
          const content = await readOptional(managed.path);
          const list = groups(content, managed.path);
          const current = list[groupIndex(list)];
          if (!current || !ownsFields(current, managed.group)) {
            return { ...connection, error: "\u6A21\u578B\u7EC4\u5DF2\u88AB\u624B\u52A8\u4FEE\u6539\u6216\u79FB\u9664\uFF0C\u81EA\u52A8\u540C\u6B65\u5DF2\u6682\u505C" };
          }
        }
        return connection;
      } catch (error) {
        return { ...connection, error: errorMessage(error) };
      }
    }));
  }
  /** 为选中 Profile 建立连接
   *
   * 未选择的独立配置不会写入；同一连接内已经管理的 Profile 继续保留。
   */
  async connect(input) {
    const instance = (await this.instances()).find((item) => item.id === input.instanceId);
    if (!instance || instance.error) throw new UserError(instance?.error || "\u627E\u4E0D\u5230\u6240\u9009 PinK \u5B9E\u4F8B");
    await this.connectAll([{ ...input, instance }]);
  }
  /** 在同一事务里同步所有目标
   *
   * 保留连接范围时，允许新增目录。自动选择 Profile 时也可加入新建的 Profile。
   */
  async connectAll(targets, { preserveScope = false, includeNewProfiles = false } = {}) {
    const catalog = await this.catalog();
    await this.store.exclusive(async () => {
      const state = await this.store.read();
      if (preserveScope && state.connections.some((connection) => {
        const target = targets.find((item) => item.instance.id === connection.id);
        return !target || !includeNewProfiles && target.profileIds.length !== connection.profileIds.length || connection.profileIds.some((id) => !target.profileIds.includes(id));
      })) {
        throw new UserError("\u8BF7\u5148\u65AD\u5F00 PinK\uFF0C\u518D\u8C03\u6574\u6570\u636E\u76EE\u5F55\u6216 Profile \u8303\u56F4");
      }
      const changes = [];
      for (const { instance, profileIds, defaultModelId } of targets) {
        if (!profileIds.length) throw new UserError("\u8BF7\u81F3\u5C11\u9009\u62E9\u4E00\u4E2A Profile");
        if (profileIds.some((id) => !instance.profiles.some((profile) => profile.id === id))) {
          throw new UserError("Profile \u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5");
        }
        if (!state.roots.includes(instance.root)) state.roots.push(instance.root);
        let connection = state.connections.find((item) => item.id === instance.id);
        if (!connection) {
          connection = {
            id: instance.id,
            root: instance.root,
            profileIds: [],
            models: [],
            defaults: [],
            syncedAt: ""
          };
          state.connections.push(connection);
        }
        connection.profileIds = [.../* @__PURE__ */ new Set([...connection.profileIds, ...profileIds])];
        changes.push(...await this.prepare({ state, connection, catalog, defaultModelId }));
      }
      await this.store.commit(changes, state);
    });
  }
  async sync(id, defaultModelId) {
    const catalog = await this.catalog();
    await this.store.exclusive(async () => {
      const state = await this.store.read();
      const connection = state.connections.find((item) => item.id === id);
      if (!connection) throw new UserError("\u8FDE\u63A5\u4E0D\u5B58\u5728", 404);
      const changes = await this.prepare({ state, connection, catalog, defaultModelId });
      await this.store.commit(changes, state);
    });
  }
  async prepare(input) {
    const { state, connection, catalog, defaultModelId } = input;
    if (defaultModelId !== void 0 && !catalog.models.some((model) => model.id === defaultModelId)) {
      throw new UserError("\u6240\u9009\u9ED8\u8BA4\u6A21\u578B\u5DF2\u4E0D\u5728 NovaDesk \u76EE\u5F55\u4E2D");
    }
    const instance = await inspectInstance(connection.root);
    if (instance.error) throw new UserError(instance.error, 409);
    const profiles = instance.profiles.filter((profile) => connection.profileIds.includes(profile.id));
    if (profiles.length !== connection.profileIds.length) {
      throw new UserError("\u5DF2\u8FDE\u63A5\u7684 Profile \u88AB\u79FB\u9664\uFF0C\u8BF7\u5148\u65AD\u5F00\u540E\u91CD\u65B0\u9009\u62E9", 409);
    }
    const modelPaths = [...new Set(await Promise.all(
      profiles.map((profile) => filePath(profile.modelsPath))
    ))];
    const changes = await this.prepareModels({
      state,
      connection,
      paths: modelPaths,
      group: modelGroup(catalog)
    });
    const mcpPaths = [...new Set(await Promise.all(
      profiles.map((profile) => filePath(profile.mcpPath))
    ))];
    changes.push(...await this.prepareImageMcp({
      state,
      connection,
      paths: mcpPaths,
      server: imageMcpServer(catalog.baseUrl, this.options.novadeskCommand)
    }));
    if (defaultModelId !== void 0) {
      const settingPaths = [...new Set(await Promise.all(
        profiles.map((profile) => filePath(profile.settingsPath))
      ))];
      changes.push(...await this.prepareDefaults({
        state,
        connection,
        paths: settingPaths,
        modelId: defaultModelId
      }));
    }
    connection.syncedAt = (/* @__PURE__ */ new Date()).toISOString();
    delete connection.error;
    return changes;
  }
  /** 准备模型组改动，连同恢复信息交给外层事务统一提交 */
  async prepareModels(input) {
    const { state, connection, paths, group: desired } = input;
    const changes = [];
    for (const file of paths) {
      if (state.connections.some((other) => other.id !== connection.id && other.models.some((item) => item.path === file))) {
        throw new UserError("\u8BE5\u6A21\u578B\u914D\u7F6E\u5DF2\u7531\u53E6\u4E00\u4E2A\u5B9E\u4F8B\u8FDE\u63A5\u7BA1\u7406", 409);
      }
      const before = await readOptional(file);
      const list = groups(before, file);
      const index = groupIndex(list);
      const current = list[index];
      const managed = connection.models.find((item) => item.path === file);
      if (!managed && current) throw new UserError("\u5DF2\u6709\u975E\u672C\u63D2\u4EF6\u7BA1\u7406\u7684\u540C\u540D\u6A21\u578B\u7EC4\uFF0C\u8BF7\u5148\u91CD\u547D\u540D", 409);
      if (managed && (!current || !ownsFields(current, managed.group))) {
        throw new UserError("\u6A21\u578B\u7EC4\u5DF2\u88AB\u624B\u52A8\u4FEE\u6539\u6216\u79FB\u9664\uFF0C\u5DF2\u505C\u6B62\u540C\u6B65\uFF0C\u8BF7\u5148\u6838\u5BF9\u914D\u7F6E", 409);
      }
      let after = before ?? "[]\n";
      if (managed) {
        managed.restoreWhole &&= before === managed.lastContent;
        for (const [key, value] of Object.entries(desired)) {
          if (!equal(current?.[key], value)) after = editJson(after, [index, key], value);
        }
        managed.group = desired;
        managed.lastContent = after;
      } else {
        const preferences = state.preferences?.[file];
        const group = preferences ? { ...desired, settings: preferences } : desired;
        after = editJson(after, [-1], group);
        connection.models.push({
          path: file,
          original: before,
          lastContent: after,
          group: desired,
          restoreWhole: true
        });
      }
      changes.push({ path: file, before, after });
    }
    return changes;
  }
  /** 合并 NovaDesk Image 条目，并记录断开时需要恢复的内容 */
  async prepareImageMcp(input) {
    const { state, connection, paths, server } = input;
    const changes = [];
    for (const file of paths) {
      if (state.connections.some((other) => other.id !== connection.id && other.imageMcp?.some((item) => item.path === file))) {
        throw new UserError("\u8BE5 MCP \u914D\u7F6E\u5DF2\u7531\u53E6\u4E00\u4E2A\u5B9E\u4F8B\u8FDE\u63A5\u7BA1\u7406", 409);
      }
      const before = await readOptional(file);
      const current = readImageMcp(before, file);
      const managed = connection.imageMcp?.find((item) => item.path === file);
      if (managed ? !equal(current, managed.server) : current !== void 0) continue;
      const after = equal(current, server) ? before : editJson(before ?? "{}\n", IMAGE_MCP_PATH, server);
      if (managed) {
        managed.restoreWhole &&= before === managed.lastContent;
        managed.server = server;
        managed.lastContent = after;
      } else {
        connection.imageMcp ??= [];
        connection.imageMcp.push({
          path: file,
          original: before,
          lastContent: after,
          server,
          restoreWhole: true
        });
      }
      changes.push({ path: file, before, after });
    }
    return changes;
  }
  /** 准备默认模型改动，并记录首次接管前的值 */
  async prepareDefaults(input) {
    const { state, connection, paths, modelId } = input;
    const changes = [];
    for (const file of paths) {
      if (state.connections.some((other) => other.id !== connection.id && other.defaults.some((item) => item.path === file))) {
        throw new UserError("\u8BE5\u9ED8\u8BA4\u6A21\u578B\u8BBE\u7F6E\u5DF2\u7531\u53E6\u4E00\u4E2A\u5B9E\u4F8B\u7BA1\u7406", 409);
      }
      const before = await readOptional(file);
      const value = settings(before, file);
      let managed = connection.defaults.find((item) => item.path === file);
      if (managed && value["chat.defaultModel"] !== managed.written) {
        throw new UserError("\u9ED8\u8BA4\u6A21\u578B\u5DF2\u88AB\u624B\u52A8\u4FEE\u6539\uFF0C\u5DF2\u4FDD\u7559\u7528\u6237\u8BBE\u7F6E", 409);
      }
      const after = editJson(before ?? "{}\n", ["chat.defaultModel"], modelId);
      if (!managed) {
        managed = {
          path: file,
          original: before,
          hadValue: Object.hasOwn(value, "chat.defaultModel"),
          previous: value["chat.defaultModel"],
          written: modelId,
          lastContent: after,
          restoreWhole: true
        };
        connection.defaults.push(managed);
      } else {
        managed.restoreWhole &&= before === managed.lastContent;
        managed.written = modelId;
        managed.lastContent = after;
      }
      changes.push({ path: file, before, after });
    }
    return changes;
  }
  /** 撤销仍由插件持有的配置，保留手动编辑并返回具体冲突 */
  async disconnect(id) {
    return this.store.exclusive(async () => {
      const state = await this.store.read();
      const connection = state.connections.find((item) => item.id === id);
      if (!connection) throw new UserError("\u8FDE\u63A5\u4E0D\u5B58\u5728", 404);
      const changes = [];
      const conflicts = [];
      const keptModels = [];
      const keptImageMcp = [];
      for (const managed of connection.models) {
        const before = await readOptional(managed.path);
        const list = groups(before, managed.path);
        const index = groupIndex(list);
        if (index < 0) continue;
        const current = { ...list[index] };
        const preferences = current.settings;
        delete current.settings;
        if (!equal(current, managed.group)) {
          conflicts.push(`${managed.path}\uFF1A\u6A21\u578B\u7EC4\u5305\u542B\u7528\u6237\u66F4\u6539\uFF0C\u5DF2\u4FDD\u7559\uFF1B\u8BF7\u624B\u52A8\u79FB\u9664\u540E\u518D\u6B21\u65AD\u5F00`);
          keptModels.push(managed);
          continue;
        }
        if (preferences !== void 0) {
          state.preferences ??= {};
          state.preferences[managed.path] = preferences;
        }
        const after = managed.restoreWhole && before === managed.lastContent ? managed.original : editJson(before, [index], void 0);
        changes.push({ path: managed.path, before, after });
      }
      for (const managed of connection.defaults) {
        const before = await readOptional(managed.path);
        const value = settings(before, managed.path);
        if (value["chat.defaultModel"] !== managed.written) {
          conflicts.push(`${managed.path}\uFF1A\u9ED8\u8BA4\u6A21\u578B\u5DF2\u88AB\u7528\u6237\u66F4\u6539\uFF0C\u4FDD\u7559\u5F53\u524D\u503C`);
          continue;
        }
        const after = managed.restoreWhole && before === managed.lastContent ? managed.original : editJson(before, ["chat.defaultModel"], managed.hadValue ? managed.previous : void 0);
        changes.push({ path: managed.path, before, after });
      }
      for (const managed of connection.imageMcp ?? []) {
        try {
          const before = await readOptional(managed.path);
          const current = readImageMcp(before, managed.path);
          if (current === void 0) continue;
          if (!equal(current, managed.server)) {
            conflicts.push(`${managed.path}\uFF1ANovaDesk Image \u5DF2\u88AB\u7528\u6237\u66F4\u6539\uFF0C\u4FDD\u7559\u5F53\u524D\u6761\u76EE`);
            continue;
          }
          const after = managed.restoreWhole && before === managed.lastContent ? managed.original : editJson(before, IMAGE_MCP_PATH, void 0);
          changes.push({ path: managed.path, before, after });
        } catch (error) {
          conflicts.push(`${managed.path}\uFF1A${errorMessage(error)}`);
          keptImageMcp.push(managed);
        }
      }
      connection.models = keptModels;
      connection.defaults = [];
      connection.imageMcp = keptImageMcp;
      if (keptModels.length || keptImageMcp.length) {
        connection.error = conflicts.join("\n");
      } else {
        state.connections = state.connections.filter((item) => item.id !== id);
      }
      await this.store.commit(changes, state);
      return conflicts;
    });
  }
};

// src/runtime.ts
import { createHash as createHash2 } from "node:crypto";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access as access2, readFile as readFile3, realpath as realpath3, stat as stat3 } from "node:fs/promises";
import os2 from "node:os";
import path4 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var PACKAGE_NAME = "novadesk-plugin-pink";
var stateDirectory = (home) => path4.join(home, ".config", "novadesk-pink");
var digest = (value) => createHash2("sha256").update(JSON.stringify(value)).digest("hex");
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
function workerAlive(lease) {
  return object(lease) && typeof lease.pid === "number" && processAlive(lease.pid) && typeof lease.heartbeat === "number" && Date.now() - lease.heartbeat < 3e4;
}
async function readWorkerLease(file) {
  return readFile3(file, "utf8").then((text) => JSON.parse(text)).catch(() => void 0);
}
function spawnWorker(launch, launchPath, onError) {
  const child = spawn(launch.executable ?? process.execPath, [launch.workerPath, launchPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.on("error", onError);
  child.unref();
}
async function findNovaDeskCommand(home) {
  const binary = process.platform === "win32" ? "novadesk.exe" : "novadesk";
  const candidates = (process.env.PATH ?? "").split(path4.delimiter).filter((directory) => path4.isAbsolute(directory)).map((directory) => path4.join(directory, binary));
  if (process.platform === "darwin") {
    const bundle = path4.join("novadesk.app", "Contents", "MacOS", binary);
    candidates.push(path4.join("/Applications", bundle), path4.join(home, "Applications", bundle));
  } else if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path4.join(home, "AppData", "Local");
    candidates.push(path4.join(local, "Programs", "novadesk", binary));
  } else if (process.env.APPIMAGE && path4.isAbsolute(process.env.APPIMAGE)) {
    candidates.push(process.env.APPIMAGE);
  }
  candidates.push(path4.join(home, ".local", "bin", binary));
  for (const candidate of new Set(candidates)) {
    if (await stat3(candidate).then((info) => info.isFile(), () => false) && await access2(candidate, constants.X_OK).then(() => true, () => false)) return candidate;
  }
  return binary;
}
async function launchConfig(packageRoot, options) {
  const home = os2.homedir();
  const configDir = await access2(path4.join(process.cwd(), "plugins.json")).then(
    () => process.cwd(),
    () => path4.join(process.env.XDG_CONFIG_HOME || path4.join(home, ".config"), "novadesk")
  );
  if (options.userDataDir !== void 0 && typeof options.userDataDir !== "string") {
    throw new UserError("userDataDir \u5FC5\u987B\u662F PinK \u7528\u6237\u6570\u636E\u76EE\u5F55\u7684\u8DEF\u5F84");
  }
  if (options.profileIds !== void 0 && (!Array.isArray(options.profileIds) || !options.profileIds.every((id) => typeof id === "string"))) {
    throw new UserError("profileIds \u5FC5\u987B\u662F Profile ID \u6570\u7EC4");
  }
  const workerPath = path4.join(packageRoot, "dist", "worker.mjs");
  const novadeskCommand = await findNovaDeskCommand(home);
  return {
    home,
    configDir,
    packageRoot,
    workerPath,
    options,
    novadeskCommand,
    parentPid: process.pid,
    executable: process.execPath,
    generation: digest([await readFile3(workerPath, "utf8"), options, configDir, packageRoot, novadeskCommand])
  };
}
function barePackage(spec) {
  const name = spec.replace(/^npm:/, "");
  const at = name.lastIndexOf("@");
  return at > 0 ? name.slice(0, at) : name;
}
function repository(spec) {
  return spec.replace(/^git\+/, "").replace(/^github:/, "").replace(/^https?:\/\/github\.com\//, "").split("#")[0].replace(/\.git$/, "");
}
async function pluginEnabled(launch) {
  const data = JSON.parse(await readFile3(path4.join(launch.configDir, "plugins.json"), "utf8"));
  if (!object(data) || !Array.isArray(data.plugins)) throw new UserError("NovaDesk \u63D2\u4EF6\u5217\u8868\u4E0D\u53EF\u8BFB");
  let dependency = "";
  try {
    const pkg = JSON.parse(await readFile3(path4.join(launch.configDir, "plugins", "package.json"), "utf8"));
    dependency = pkg.dependencies?.[PACKAGE_NAME] ?? "";
  } catch {
  }
  const own = await realpath3(launch.packageRoot).catch(() => launch.packageRoot);
  for (const item of data.plugins) {
    if (!object(item) || typeof item.spec !== "string") continue;
    const spec = item.spec;
    let match = barePackage(spec) === PACKAGE_NAME;
    if (dependency && repository(spec) === repository(dependency)) match = true;
    if (spec.startsWith("file:") || spec.startsWith("~") || spec.startsWith(".") || path4.isAbsolute(spec)) {
      let local = spec.startsWith("file://") ? fileURLToPath2(spec) : spec.replace(/^file:/, "");
      if (local.startsWith("~/")) local = path4.join(launch.home, local.slice(2));
      const resolved = await realpath3(path4.resolve(launch.configDir, local)).catch(() => "");
      match = resolved === own;
    }
    if (match) return item.off !== true;
  }
  return false;
}

// src/bridge.ts
var Bridge = class {
  constructor(launch) {
    this.launch = launch;
    this.directory = stateDirectory(launch.home);
    this.control = path5.join(this.directory, "control.json");
    this.statusPath = path5.join(this.directory, "status.json");
    this.store = new StateStore(this.directory);
    this.manager = new ConnectionManager(this.store, async () => {
      if (!this.catalog) throw new UserError("\u5C1A\u672A\u6536\u5230 NovaDesk \u6A21\u578B\u76EE\u5F55");
      return this.catalog;
    }, { novadeskCommand: launch.novadeskCommand });
  }
  launch;
  directory;
  control;
  statusPath;
  store;
  manager;
  catalog;
  async status() {
    const text = await readOptional(this.statusPath);
    if (!text) return { state: "idle", updatedAt: "" };
    return JSON.parse(text);
  }
  async publish(status) {
    const previous = await this.status();
    if (digest({ ...previous, updatedAt: "" }) === digest({ ...status, updatedAt: "" })) return;
    const updated = { ...status, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    await replaceFile(this.statusPath, JSON.stringify(updated, null, 2));
  }
  /** 解析要同步的用户数据目录及其中选定的 Profile */
  async targets(connections) {
    const { userDataDir, profileIds } = this.launch.options;
    const roots = userDataDir === void 0 ? await findDefaultRoots({
      platform: process.platform,
      home: this.launch.home,
      env: process.env
    }) : [await canonicalRoot(userDataDir)];
    if (userDataDir === void 0) {
      for (const connection of connections) {
        if (!roots.includes(connection.root)) roots.push(await canonicalRoot(connection.root));
      }
    }
    if (!roots.length) {
      throw new UserError("\u627E\u4E0D\u5230 PinK \u7528\u6237\u6570\u636E\u76EE\u5F55\uFF0C\u8BF7\u5148\u542F\u52A8\u4E00\u6B21 PinK \u6216\u8BBE\u7F6E userDataDir");
    }
    const instances = await Promise.all([...new Set(roots)].map(inspectInstance));
    for (const instance of instances) {
      if (instance.error) throw new UserError(`${instance.root}\uFF1A${instance.error}`);
    }
    const requested = new Set(profileIds);
    const targets = instances.map((instance) => ({
      instance,
      profileIds: instance.profiles.filter((profile) => !profileIds || requested.has(profile.id)).map((profile) => profile.id)
    }));
    if (profileIds && [...requested].some((id) => !targets.some((target) => target.profileIds.includes(id)))) {
      throw new UserError("\u627E\u4E0D\u5230\u6307\u5B9A\u7684 Profile\uFF0C\u8BF7\u6838\u5BF9 profileIds");
    }
    const selected = targets.filter((target) => target.profileIds.length);
    if (!selected.length) throw new UserError("\u8BF7\u81F3\u5C11\u9009\u62E9\u4E00\u4E2A Profile");
    return selected;
  }
  /** 找到用户数据目录后创建检测标记，让原生 Agent 列表显示 PinK */
  async initialize() {
    await this.manager.initialize();
    const { connections } = await this.store.read();
    const targets = await this.targets(connections);
    await mkdir2(path5.join(this.directory, "detected"), { recursive: true, mode: 448 });
    if (await readOptional(this.control) === null) {
      await replaceFile(this.control, "{}\n");
    }
    const roots = connections.length ? connections.map((connection) => connection.root) : targets.map((target) => target.instance.root);
    return this.publish({ ...await this.status(), root: roots[0], roots });
  }
  async restore() {
    const conflicts = [];
    const { connections } = await this.store.read();
    for (const connection of connections) {
      try {
        conflicts.push(...await this.manager.disconnect(connection.id));
      } catch (error) {
        conflicts.push(`${connection.root}\uFF1A${errorMessage(error)}`);
      }
    }
    await this.publish({
      state: conflicts.length ? "error" : "disconnected",
      ...conflicts.length ? { error: conflicts.join("\n") } : {}
    });
    return conflicts;
  }
  /** 将原生 Agent 选择同步到 PinK 配置
   *
   * 应用失败时回退到最近成功的模型，并返回该模型是否存在；断开分支返回 false。
   */
  async reconcile() {
    const enabled = await pluginEnabled(this.launch);
    if (!enabled) {
      await this.restore();
      return false;
    }
    const before = await readOptional(this.control);
    const current = JSON.parse(before ?? "{}");
    if (!object(current)) throw new UserError("Agent \u63A7\u5236\u6587\u4EF6\u683C\u5F0F\u65E0\u6548");
    const selected = typeof current.model === "string" ? current.model : "";
    const wantsConnection = selected.startsWith("novadesk/") && typeof current.key === "string" && !!current.key;
    const status = await this.status();
    const controlDigest = digest(before);
    if (!wantsConnection) {
      if (status.failedControl === controlDigest) return false;
      await this.restore();
      return false;
    }
    if (status.failedControl === controlDigest) return !!status.appliedModel;
    try {
      this.catalog = catalogFromControl(current);
      const model = selected.slice("novadesk/".length);
      if (!this.catalog.models.some((item) => item.id === model)) throw new UserError("\u6240\u9009\u6A21\u578B\u4E0D\u5728\u76EE\u5F55\u4E2D");
      const { connections } = await this.store.read();
      const targets = await this.targets(connections);
      const desired = digest([
        model,
        this.catalog,
        imageMcpServer(this.catalog.baseUrl, this.launch.novadeskCommand),
        targets.map(({ instance, profileIds }) => [
          instance.root,
          instance.profiles.filter((profile) => profileIds.includes(profile.id)).map((profile) => [profile.id, profile.mcpPath])
        ])
      ]);
      if (status.state === "connected" && status.appliedDigest === desired && connections.length === targets.length) return true;
      const connectedIds = new Set(connections.map((connection) => connection.id));
      const modelChanged = status.appliedModel !== selected;
      await this.manager.connectAll(targets.map((target) => ({
        ...target,
        defaultModelId: modelChanged || !connectedIds.has(target.instance.id) ? model : void 0
      })), {
        preserveScope: true,
        includeNewProfiles: this.launch.options.profileIds === void 0
      });
      const roots = targets.map((target) => target.instance.root);
      await this.publish({
        state: "connected",
        root: roots[0],
        roots,
        appliedModel: selected,
        appliedDigest: desired
      });
      return true;
    } catch (error) {
      if (before !== null && await readOptional(this.control) === before) {
        await replaceFile(this.control, editJson(before, ["model"], status.appliedModel));
      }
      await this.publish({
        ...status,
        state: "error",
        error: errorMessage(error),
        failedControl: digest(await readOptional(this.control))
      });
      return !!status.appliedModel;
    }
  }
  async report(error) {
    await this.publish({ ...await this.status(), state: "error", error: errorMessage(error) });
  }
};

// src/index.ts
var started;
async function start(options = {}) {
  const packageRoot = fileURLToPath3(new URL("../", import.meta.url));
  const launch = await launchConfig(packageRoot, options);
  const directory = stateDirectory(launch.home);
  const leasePath = path6.join(directory, "worker.json");
  const launchPath = path6.join(directory, "launch.json");
  const existing = await readWorkerLease(leasePath);
  if (workerAlive(existing) && existing.configDir !== launch.configDir) {
    throw new Error("\u53E6\u4E00\u4E2A NovaDesk \u914D\u7F6E\u6B63\u5728\u7BA1\u7406 PinK\uFF0C\u8BF7\u5148\u4ECE\u539F\u914D\u7F6E\u65AD\u5F00");
  }
  const bridge = new Bridge(launch);
  await bridge.initialize().catch((error) => bridge.report(error));
  await replaceFile(launchPath, JSON.stringify(launch));
  let checking = false;
  async function ensureWorker() {
    if (checking) return;
    checking = true;
    try {
      if (!await pluginEnabled(launch)) return;
      const lease = await readWorkerLease(leasePath);
      if (workerAlive(lease)) return;
      await replaceFile(launchPath, JSON.stringify(launch));
      spawnWorker(launch, launchPath, (error) => {
        void bridge.report(error);
      });
    } finally {
      checking = false;
    }
  }
  await ensureWorker();
  const timer = setInterval(() => {
    void ensureWorker().catch((error) => bridge.report(error));
  }, 1e3);
  timer.unref();
}
var index_default = {
  id: "pink",
  server: async (_input, options) => {
    started ??= start(options).catch((error) => {
      started = void 0;
      throw error;
    });
    await started;
    return {};
  }
};
export {
  index_default as default
};
