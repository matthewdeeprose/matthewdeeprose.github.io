// Maths speech rules — the repairs put right on a COPY of an equation's MathML before the Speech
// Rule Engine (SRE) reads it, so what is spoken says what a listener needs. One plain-JS global,
// `window.MathsSpeechRules`, shared by every page that speaks maths: Read Aloud in an export
// (read-aloud.js) and, once it loads this file, the tools page. It holds no state, touches no
// DOM at load, and knows nothing of Read Aloud. The page's own MathML is never changed; the speech
// goes wherever the caller puts it (Read Aloud keeps it in data-read-aloud-speech, never aria-label).
//
//   MathsSpeechRules.forSpeech(math, domain, options)    -> { mathml, labels }
//   MathsSpeechRules.restoreLabels(speech, labels, domain, options) -> speech  (the bracket and equivalence words too, ClearSpeak only)
//   options.readAloud (RA-161) is passed by the two voices (Read Aloud, the tools page) and by nobody else: it adds the wordings a
//   student asked for (register 63), which a quiz answer's accessible name must not carry.
//
// ClearSpeak gets every repair below. Any other domain (MathSpeak) gets exactly one, the drop of the upright marker on a
// single-character identifier (RA-138), so it no longer says "normal" before an upright letter; the rest is as MathJax wrote it.

window.MathsSpeechRules = (function () {
    // Maths speech (ClearSpeak): the MathML namespace for elements we add, the two capital
    // Deltas (upright, which ClearSpeak says "triangle"; italic, which it says "Delta"),
    // and the bracket pairs it drops around a single symbol.
    const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
    const CAPITAL_DELTA = "Δ";
    const ITALIC_CAPITAL_DELTA = "\u{1D6E5}";
    // A degree sign is written as a superscript ring (RING OPERATOR, or the degree sign itself).
    // ClearSpeak reads that as "raised to the composed with power".
    const DEGREE_RING_SIGNS = Object.freeze(["∘", "°"]);
    const DEGREE_SIGN = "°";
    // A dot between vectors is a dot product. MathJax writes \cdot as a DOT OPERATOR (U+22C5; a middle dot
    // U+00B7 is accepted too), which ClearSpeak reads "times". A vector is marked by an arrow or hat accent
    // (RIGHTWARDS ARROW, COMBINING RIGHT ARROW ABOVE; "^", MODIFIER LETTER CIRCUMFLEX), a bold letter, or nabla.
    const DOT_OPERATORS = Object.freeze(["⋅", "·"]);
    const DOT_WORD = "dot";
    const VECTOR_ACCENTS = Object.freeze(["→", "⃗", "^", "ˆ"]);
    const VECTOR_BOLD_VARIANTS = Object.freeze(["bold", "bold-italic"]);
    const NABLA = "∇";
    const VECTOR_SCRIPT_ELEMENTS = Object.freeze(["msub", "msup", "msubsup", "munder", "munderover"]);
    const DIFFERENTIAL_D = "d";
    const FLOOR_CEILING_BRACKETS = Object.freeze([
        Object.freeze({ open: "⌊", close: "⌋", name: "floor" }),
        Object.freeze({ open: "⌈", close: "⌉", name: "ceiling" }),
    ]);
    // Handwritten maths (RA-65). ClearSpeak reads the logical-not sign as "normal not sign" with an invisible "times" before a
    // bracket, the slanted less-or-equal and greater-or-equal signs as "slanted equals", and the long implication arrow as
    // "long right double arrow" where the short one says "right double arrow".
    const NOT_SIGN = "¬";
    const NOT_WORD = "not";
    const SLANTED_COMPARISONS = Object.freeze({ "⩽": "≤", "⩾": "≥" });
    // A student's feedback (RA-94, register 63). ClearSpeak reads the implication arrows "right double arrow" and the like, the
    // equivalence sign "is identical to" and a typed ampersand "ampersand", and speaks round brackets "open paren" / "close
    // paren". A mathematician says "implies", "is implied by", "if and only if", "is equivalent to", "and" and "open bracket".
    // The arrows (the long and the short form of each) and the ampersand are put right on the MathML copy; the equivalence
    // sign and the bracket words are put right in the speech afterwards (see restoreLabels), as a rewrite of the signs in
    // the MathML would change how SRE groups what is around them.
    const ARROW_WORDS = Object.freeze({
        "⟹": "implies", "⇒": "implies",
        "⟸": "is implied by", "⇐": "is implied by",
        "⟺": "if and only if", "⇔": "if and only if",
    });
    // The ampersand a person types (\&) is an identifier in MathJax's MathML; an operator is accepted too. One inside a typed
    // note (\text{R\&D}) is a <mtext> and is not touched.
    const AMPERSAND_SIGN = "&";
    // RA-120 (register 63, F5): the "and" a typed ampersand or a logical-and sign (U+2227, \land and \wedge) makes is said with a
    // pause either side, "R, and, S". It goes in as a letters-only placeholder word (SRE would speak the commas of a note as the
    // word "comma", measured RA-120) and restoreLabels swaps it for the spoken words, taking the space before it so the comma
    // sits on the word it follows. The word "and" is never rewritten, so "if and only if" and a typed note are left as they were.
    const LOGICAL_AND_SIGN = "∧";
    const AND_SIGNS = Object.freeze([AMPERSAND_SIGN, LOGICAL_AND_SIGN]);
    const AND_PAUSE_SPOKEN = ", and,";
    const AND_PAUSE_TOKEN = "andpause";
    // SRE's ClearSpeak words after the maths is spoken, and what is said instead. A round bracket's word becomes "bracket"
    // (the British word); SRE already says "open bracket" for a square one, so that becomes "open square bracket" and the two
    // stay apart. One pass over the string, so a word that has just been put in is never changed again.
    const SPEECH_WORDS = Object.freeze({
        "open paren": "open bracket",
        "close paren": "close bracket",
        "open bracket": "open square bracket",
        "close bracket": "close square bracket",
        "is identical to": "is equivalent to",
        "is not identical to": "is not equivalent to",
        "is an element of": "an element of",
        "is not an element of": "not an element of",
    });
    const SPEECH_WORDS_PATTERN = /\b(?:open paren|close paren|open bracket|close bracket|is identical to|is not identical to|is an element of|is not an element of)\b/g;
    // Register 63 F7, RA-146 measured and RA-147 built: ClearSpeak says ∈ "an element of" and ∉ "not an element of", the words a
    // student asked for on 18 November 2026 (SRE's own preferences all keep an "is" or another word). A typed note (\text{...}) that
    // says "is an element of" is the author's own words and is kept: the phrase goes into the MathML as a letters-only placeholder
    // and is put back AFTER the speech words are rewritten.
    const TYPED_MEMBERSHIP_PHRASE = /\bis (?:not )?an element of\b/g;
    const TYPED_MEMBERSHIP_TOKEN = "typedphrase";
    const CLEARSPEAK_DOMAIN = "clearspeak";
    // A typed note inside a formula (\text{...}): SRE reads the word "Tr" as the function trace, and speaks the full stop of an
    // abbreviation and of the end of the note. "Tr" becomes the two letters; a full stop after a letter that comes before a
    // space, a bracket or the end, and a full stop that ends the note, are dropped. A decimal point and a stop inside an
    // abbreviation ("G.S.") are left alone.
    const TRACE_WORD = /\bTr\b/g;
    const TRACE_SPELLED = "T r";
    const STOP_AFTER_LETTER = /(?<=[A-Za-z])\.(?=[\s )]|$)/g;
    const STOP_ENDING_NOTE = /\.(?=[\s ]*$)/;
    function protectTypedMembershipPhrases(root, labels) {
        Array.from(root.querySelectorAll("mtext")).forEach((note) => {
            const protectedText = note.textContent.replace(TYPED_MEMBERSHIP_PHRASE, (phrase) => {
                const letters = labels.filter((l) => l.token.startsWith(TYPED_MEMBERSHIP_TOKEN)).length.toString(26).replace(/[0-9a-p]/g, (d) => String.fromCharCode(97 + parseInt(d, 26)));
                const token = TYPED_MEMBERSHIP_TOKEN + letters;
                labels.push({ token, spoken: phrase });
                return token;
            });
            if (protectedText !== note.textContent) note.textContent = protectedText;
        });
    }

    // Only an aligned display (displaystyle) loses the "blank" of an empty first cell; a matrix or a plain array keeps it.
    const ALIGNED_DISPLAY = "displaystyle";
    // Chemistry (RA-68). An export's MathML puts an upright element symbol (H, O, N, Na) next to a script or another symbol with no
    // operator between them, and ClearSpeak reads that as function application: "H sub 2 of O". An invisible times (U+2062) between
    // them says nothing, which is how the tools page already hears it. Only an upright capital-letter symbol qualifies.
    const INVISIBLE_TIMES = "⁢";
    const SCRIPT_ELEMENTS = Object.freeze(["msub", "msup", "msubsup"]);
    const UPRIGHT_VARIANT = "normal";
    const ELEMENT_SYMBOL = /^[A-Z][a-z]?$/;
    // RA-135 (register 71, ruling R30 = F2b). SRE says "normal" before every single upright letter ("normal H sub 2 normal O",
    // "normal d x", "normal e to the x-th power"), which tells a listener nothing. A single character is counted by code point.
    const SINGLE_CHARACTER = 1;

    function mathElement(name, text) {
        const el = document.createElementNS(MATHML_NS, name);
        if (text) el.textContent = text;
        return el;
    }

    // ---- Read Aloud's wordings from a student's second review (register 63; RA-159 measured, RA-161 built) -------------------------
    // These are for the VOICE only. The caller opts in with options.readAloud (Read Aloud in an export, and the tools page's own
    // reader). The quiz names an answer made of maths through the same two functions and does not opt in, so a quiz answer's
    // accessible name is exactly what it was. ClearSpeak only: MathSpeak never reaches any of this.
    //   W1/W2  "a, an element of the integers", "a, b, elements of the integers" (plural only for two or more items before it)
    //   W3     "the limit as x approaches 0 of the fraction with numerator sine x ... (RA-185)"  W4  "the vector v" for every arrow-marked vector
    //   W5     a cases block, "if" and pauses       W6  a round or square matrix, brackets named, commas, "end of matrix"
    //   W7     "a is equivalent to b mod n"         Q2  an equation ending in a box says "Q.E.D." (not after an operator word)
    // RA-164 (register 63; the owner's L7, L6 and O38 decisions of 25 November 2026), same opt-in, ClearSpeak only:
    //   L      a lone "a" straight after a number, "2, a, plus b"     Q  the box's Q.E.D. has a comma pause before it
    //   N      a numbered equation takes W1/W2 as an unnumbered one does ("Equation 1: a, b, elements of the integers")
    // The repairs go in as letters-only placeholder words ending in "q" (so one is never the start of another), and the words
    // are put right in the speech afterwards. A typed note (\text{...}) keeps its own words: each phrase these rewrites look for
    // is protected inside a note first.
    const ARROW_ACCENTS = Object.freeze(["→", "⃗"]);
    const LIMIT_WORD = "lim";
    const LIMIT_ARROW = "→";
    const LIMIT_TARGET_KINDS = Object.freeze(["mi", "mn"]);
    const MATRIX_BRACKETS = Object.freeze({ "(": "round", "[": "square" });
    const MATRIX_CLOSING = Object.freeze({ "(": ")", "[": "]" });
    const CASES_BRACE = "{";
    // RA-164 (register 63, L7): a number then a lone "a" in a typed note ("Take 2 a day") is the author's own words and is protected
    // too, with the same lookahead the speech rule below uses. The whole number goes into the placeholder, so no digit is left
    // glued to it.
    const NUMBER_THEN_A_TYPED = /(?<![\w.])\d+(?:\.\d+)?\s+a(?=\s|$|,)/g;
    const NOTE_PHRASES = Object.freeze([
        /\ban element of\b/g,
        /\blim over \S+ right arrow \S+ of\b/g,
        /\bright arrow\b/g,
        /\b(?:of|times) mod\b/g,
        NUMBER_THEN_A_TYPED,
        // RA-185 (register 63, S3): the phrases the student's-wording rewrites below look for (percent, almost equals, dot above, partial
        // differential, a negative or fraction power) and the doubled "the the fraction with" repair, so a typed note keeps its own words.
        /\bpercent sign\b/g,
        /\balmost equals\b/g,
        /\bdot above\b/g,
        /\bpartial differential\b/g,
        /\bto the negative \S+ power\b/g,
        /\braised to the \d+ divided by \d+ power\b/g,
        /\bthe the fraction with\b/g,
        // RA-192: the brace and underline words below.
        /\b(?:over bottom brace(?: over)?|top brace(?: under)?|over horizontal bar)\b/g,
        // RA-192: a note's first word, which may follow a limit, where the engine's own "of" or "times" is dropped.
        /(?<=^\s*)(?:of|times)\b/g,
    ]);
    const BOX_TAIL = /\s*(white medium square|black medium square|backslash qed)\s*$/;
    const BOX_AFTER_OPERATOR = /(plus|minus|times|divided by|equals|over|is|of|to|and|or|less than|greater than)$/;
    const BOX_SPOKEN = "Q.E.D.";
    // RA-164 (register 63, Q, the owner's L6 listen of 25 November 2026): a comma pause before "Q.E.D." (RA-162's comma arm).
    const BOX_PAUSE = ", ";
    // RA-164 (register 63, L7, RA-163 arm D): a lone maths letter "a" straight after a number is said with a comma either side,
    // "2, a, plus b", because the voice reads "2 a" as the article. Only a letter that follows a digit is touched ("2 plus a",
    // "a over 2", "a, an element of the integers" keep their words), and a pause word that follows the new comma does not double it.
    // RA-166 (register 63, L9, the owner's listen of 26 November 2026, Read Aloud's own voice): the commas either side made too long a
    // gap after the number (L8). Where the a is the LAST word of the maths (only spaces or commas after it) the voice says the article
    // for a lower-case a, so it is a capital: "1 over 2 A," (RA-165 arm C). Where words follow it the comma after is kept and the one
    // before goes: "2 a, plus b" (arm B). A placeholder word after the a (a pause word, a box) counts as words following. The
    // trailing comma at the end is kept, as the heard form and today's words have it. The end rule is tried first and consumes the
    // last a, so the middle rule never sees it.
    const NUMBER_THEN_A_END = /(\d)\s+a[\s,]*$/;
    const NUMBER_THEN_A_END_SPOKEN = "$1 A,";
    const NUMBER_THEN_A = /(\d)\s+a(?=\s|$|,)/g;
    const NUMBER_THEN_A_SPOKEN = "$1 a,";
    const DOUBLED_PAUSE_AFTER_A = /(\d [aA],)\s*,/g;
    // RA-170 (register 63, L12, the owner's listen of 26 November 2026, Read Aloud's own voice, n = 1): where the a is followed by a letter,
    // a power, a subscript or any word that is not an operator word, "2 a, squared" and "4 a, c" did not sound like the letter, and a capital
    // with no comma did ("2 A squared", "4 A c"). An operator word keeps RA-166's "2 a, plus b" (heard right at L10). A label placeholder or
    // a box after the a also keeps today's words: the owner's listen did not cover them and the final words cannot show them. Tried after the
    // end rule and before the middle rule, so a lone a that ends the maths is already "A," and one before an operator is still "a,".
    const NUMBER_THEN_A_OPERATOR_WORDS = Object.freeze(["plus", "minus", "times", "equals", "is", "an", "divided", "not"]);
    const NUMBER_THEN_A_BEFORE_WORD = /(\d)\s+a\s+(?!(?:white|black) medium square|backslash qed)(?=(\S+))/g;    // RA-164 (O38, the owner's default): an equation number the rules put in as a letters-only placeholder word, which may start the
    // speech of a numbered equation ("Equation 1:"). W1/W2 look past it.
    const EQUATION_LABEL_PREFIX = "(?:equationlabel[a-p]+ )?";
    const LIST_MEMBERSHIP = new RegExp("^(" + EQUATION_LABEL_PREFIX + ")((?:\\S+ comma )*\\S+) an element of\\b(?![^]*comma \\S+ (?:not )?an element of\\b)");

    // RA-185 (register 63, S3; measured at RA-183): the student's own words for ten lines, ClearSpeak and Read Aloud only (this file's
    // readAloud opt-in), so MathSpeak and a quiz answer's accessible name never reach them. Each is a word-for-word rewrite of what SRE
    // says, scoped to its own kind of line:
    //   2.5 percent        "12 percent sign" -> "12 percent"          5.5 approx    "almost equals" -> "approximately equal to"
    //   3.3 neg            "to the negative 1 power" -> "to the minus 1" (digits only; "e to the negative x power" is left)
    //   3.4 fracExp        "raised to the 1 divided by 2 power" -> "to the 1 over 2"
    //   7.4 partialD       "partial differential" -> "partial d" (the long fraction form stays, his Section 13 choice)
    //   7.5 dotAbove       "x dot above" -> "x dot"                   8.3 ofD       "integral over R of f of d A" -> "of f d A"
    // and two on the MathML copy: 2.8 unitsTimes (a number before a typed unit note says no "times") and 12.1 given (a bar inside
    // P(...) says "given", not "divides"). 1.11 matrixRows is in readAloudSpeech's W6 below.
    const SPEECH_REWRITES = Object.freeze([
        Object.freeze({ from: /\bpercent sign\b/g, to: "percent" }),
        Object.freeze({ from: /\bto the negative (\d+) power\b/g, to: "to the minus $1" }),
        Object.freeze({ from: /\braised to the (\d+) divided by (\d+) power\b/g, to: "to the $1 over $2" }),
        Object.freeze({ from: /\balmost equals\b/g, to: "approximately equal to" }),
        Object.freeze({ from: /\bdot above\b/g, to: "dot" }),
        Object.freeze({ from: /\bpartial differential\b/g, to: "partial d" }),
        Object.freeze({ from: /\b(integral(?: over \S+)? of \S+) of d (\S+)/g, to: "$1 d $2" }),
        // The engine's "raised to the" and the long fraction form's own "the fraction" meet as "the the fraction" (RA-182, nest 1 and 5).
        Object.freeze({ from: /\bthe the fraction with\b/g, to: "the fraction with" }),
    ]);
    const BRACE_AND_LINE_WORDS = Object.freeze([
        [/\bover bottom brace over\b/g, "with a brace below labelled"],
        [/\bover bottom brace\b/g, "with a brace below"],
        [/\btop brace under\b/g, "with a brace above labelled"],
        [/\btop brace\b/g, "with a brace above"],
        [/\bover horizontal bar\b/g, "underlined"],
    ]);
    const MATRIX_ROW_WORDS = Object.freeze(["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"]);
    const PROBABILITY_NAMES = Object.freeze(["P", "p", "Pr"]);
    const VERTICAL_BARS = Object.freeze(["∣", "|"]);
    const FUNCTION_APPLICATION = "⁡";
    const GIVEN_WORD = "given";

    const lettersOf = (n) => n.toString(26).replace(/[0-9a-p]/g, (d) => String.fromCharCode(97 + parseInt(d, 26)));
    const wantsReadAloud = (options) => !!(options && options.readAloud);
    const freshToken = (labels, prefix) => prefix + lettersOf(labels.filter((l) => l.token.startsWith(prefix)).length) + "q";
    const addToken = (labels, prefix, spoken, attachLeft) => {
        const token = freshToken(labels, prefix);
        labels.push({ token, spoken, attachLeft: !!attachLeft });
        return mathElement("mtext", token);
    };

    // The typed-note guard widened to the phrases the rewrites above look for (RA-147's own guard keeps only the membership phrase).
    function protectTypedNotes(root, labels) {
        Array.from(root.querySelectorAll("mtext")).forEach((note) => {
            if (/^[a-z]+q$/.test(note.textContent.trim()) && labels.some((l) => l.token === note.textContent.trim())) return;
            let text = note.textContent;
            NOTE_PHRASES.forEach((pattern) => {
                text = text.replace(pattern, (phrase) => {
                    const token = freshToken(labels, "typednotewords");
                    labels.push({ token, spoken: phrase });
                    return token;
                });
            });
            if (text !== note.textContent) note.textContent = text;
        });
    }

    // W3: munder(lim, x -> a) becomes "the limit as x approaches a of", with "the fraction" before a fraction that follows. Only a
    // simple target is touched; a one-sided limit (0 with a plus) keeps today's words.
    function speakLimits(root, labels) {
        Array.from(root.querySelectorAll("munder")).forEach((under) => {
            const base = under.children[0];
            const script = under.children[1];
            if (!base || !script || base.localName !== "mo" || base.textContent.trim() !== LIMIT_WORD) return;
            const kids = script.localName === "mrow" ? Array.from(script.children) : [];
            if (kids.length !== 3 || kids[1].textContent.trim() !== LIMIT_ARROW) return;
            if (!LIMIT_TARGET_KINDS.includes(kids[0].localName) || !LIMIT_TARGET_KINDS.includes(kids[2].localName)) return;
            const next = under.nextElementSibling;
            const wrap = mathElement("mrow");
            wrap.append(addToken(labels, "limitaswords", "the limit as"), kids[0], addToken(labels, "approacheswords", "approaches"), kids[2], addToken(labels, "ofwords", "of"));
            // RA-185 (register 63, S3), the cause of RA-182's doubled words: this rule used to put "the fraction" before a fraction that
            // follows, and the long form (RA-182) says "the fraction with numerator ..." itself, so the export read "of the fraction the
            // fraction with". The rule no longer adds it. The tools page's own MathML has an invisible function application (U+2061)
            // between the limit and the fraction, for which SRE says "of": the rule's "of" is already there, so that mark is dropped
            // when a fraction follows ("of of the fraction with" on the tools page).
            const after = next && next.localName === "mo" && next.textContent.trim() === FUNCTION_APPLICATION ? next.nextElementSibling : null;
            if (after && after.localName === "mfrac") next.remove();
            under.replaceWith(wrap);
        });
    }

    // W4: a letter under an arrow accent (\vec v) is "the vector v", wherever it stands.
    function speakVectorWords(root, labels) {
        Array.from(root.querySelectorAll("mover")).forEach((over) => {
            const base = over.children[0];
            const accent = over.children[1];
            if (!base || !accent || accent.localName !== "mo" || !ARROW_ACCENTS.includes(accent.textContent.trim())) return;
            const wrap = mathElement("mrow");
            wrap.append(addToken(labels, "thevectorwords", "the vector"), base);
            over.replaceWith(wrap);
        });
    }

    // W5 (a cases block, a left brace) and W6 (a round or square matrix): pauses and words round the cells. The placeholders
    // are put into the cells; restoreLabels arranges the words (see readAloudSpeech).
    // Only the shapes RA-159 measured are touched; anything else keeps today's words (RA-161 measured these on a second fixture):
    // cases need a left brace with NO closing fence (a braced matrix has one) and two cells to a row; a condition that starts with
    // the author's own words (\text{if }, \text{otherwise}) gets no "if" of ours. A matrix needs at least two rows of at least two
    // cells (SRE says "column matrix" and "row matrix" otherwise, and the wording would not fit), no empty cell (it would read
    // "a,;"), the matching closing bracket, and to be the only matrix in the equation (a product of two lost its "times").
    // The tools page's MathJax puts a cases block's brace and table one row deeper than an export does. Lift
    // them, so that the rule below finds the brace, the table and the closer side by side (RA-192).
    function liftNestedCases(root) {
        Array.from(root.querySelectorAll("mrow")).forEach((outer) => {
            const [inner, closer] = Array.from(outer.children);
            if (outer.children.length !== 2 || inner.localName !== "mrow" || inner.children.length !== 2) return;
            if (closer.localName !== "mo" || closer.textContent.trim() !== "") return;
            if (inner.children[0].textContent.trim() !== CASES_BRACE || inner.children[1].localName !== "mtable") return;
            inner.replaceWith(...Array.from(inner.children));
        });
    }

    function speakTableWords(root, labels) {
        liftNestedCases(root);
        const fences = Array.from(root.querySelectorAll("mrow")).filter((fence) => {
            const [open, table, close] = Array.from(fence.children);
            return fence.children.length === 3 && table.localName === "mtable" && !!open && !!close;
        });
        const matrixCount = fences.filter((fence) => !!MATRIX_BRACKETS[fence.children[0].textContent.trim()]).length;
        fences.forEach((fence) => {
            const [open, table, close] = Array.from(fence.children);
            const kind = open.textContent.trim();
            const rows = Array.from(table.children).filter((r) => r.localName === "mtr");
            if (kind === CASES_BRACE) {
                if (close.textContent.trim() !== "" || rows.some((row) => row.children.length !== 2)) return;
                rows.forEach((row) => {
                    const cells = Array.from(row.children);
                    // RA-192: the tools page's MathJax wraps a condition in an mrow of its own, so look through it for a typed "if".
                    let first = cells[1].children[0];
                    while (first && first.localName === "mrow") first = first.children[0];
                    const ownWords = !!first && first.localName === "mtext";
                    cells[0].append(addToken(labels, "casepausewords", ",", true));
                    if (!ownWords) cells[1].prepend(addToken(labels, "caseifwords", "if"));
                    cells[1].append(addToken(labels, "casestopwords", ".", true));
                });
                return;
            }
            const bracket = MATRIX_BRACKETS[kind];
            if (!bracket || matrixCount !== 1 || close.textContent.trim() !== MATRIX_CLOSING[kind]) return;
            const widths = rows.map((row) => row.children.length);
            if (rows.length < 2 || widths[0] < 2 || widths.some((w) => w !== widths[0])) return;
            if (rows.some((row) => Array.from(row.children).some((cell) => !cell.textContent.trim()))) return;
            rows.forEach((row, r) => {
                const cells = Array.from(row.children);
                cells.forEach((cell, c) => {
                    if (c < cells.length - 1) cell.append(addToken(labels, "cellpausewords", ",", true));
                });
                // RA-185 (register 63, S3, 1.11): a full stop ends each row but the last, so the voice stops between rows.
                if (r < rows.length - 1) cells[cells.length - 1].append(addToken(labels, "rowsemiwords", ".", true));
                else cells[cells.length - 1].append(addToken(labels, "matrixendwords", "", true));
            });
            fence.before(addToken(labels, "matrixstart" + bracket + "words", ""));
        });
    }

    // The ClearSpeak words, in the speech, before the labels go back (Read Aloud only).
    function readAloudSpeech(speech, labels) {
        // RA-185 (register 63, S3): the student's own words, a rewrite of SRE's speech scoped to each kind of line (see SPEECH_REWRITES).
        SPEECH_REWRITES.forEach(({ from, to }) => {
            speech = speech.replace(from, to);
        });
        // W1/W2: "a an element of the integers" / "a comma b an element of ..." as the whole speech starts. A list of separate
        // memberships (x in A, y in B) is left alone; the plural needs two or more items before the phrase. A numbered equation
        // ("Equation 1:" first) was left as RA-159 measured it; RA-164 (O38, the owner's default) gives it the unnumbered words.
        speech = speech.replace(LIST_MEMBERSHIP, (m, label, items) => {
            const list = items.split(" comma ");
            return label + list.join(", ") + ", " + (list.length > 1 ? "elements of" : "an element of");
        });
        // W7: SRE reads the "mod" of (mod n) as a function, "of mod" or "times mod".
        speech = speech.replace(/ (?:of|times) mod\b/g, " mod");
        // RA-192 (register 63): our "of" after a limit is followed by the engine's own "of" (the tools page's
        // MathML) or "times" (an export's), when a bracket comes next. Braces and a line below: owner, 31 Dec 2026.
        speech = speech.replace(/\b(ofwords[a-p]*q) (?:of|times)\b/g, "$1");
        BRACE_AND_LINE_WORDS.forEach(([said, clearer]) => { speech = speech.replace(said, clearer); });
        // W5: a full stop after "cases" so the first case starts a new sentence.
        speech = speech.replace(/\b(\d+ cases) (?=Case 1:)/g, "$1. ");
        // W6: name the brackets, drop "Column n," labels, and end the matrix.
        speech = speech.replace(/matrixstart(round|square)words[a-p]*q (the \d+ by \d+ matrix) (.*?) ?matrixendwords[a-p]*q/g, (m, kind, intro, body) =>
            // RA-185 (register 63, S3, 1.11): "first row, 1, 2. second row, 3, 4. end of matrix." (an ordinal row word, a full stop between rows).
            intro + " in " + kind + " brackets, " + body.replace(/Column \d+, /g, "").replace(/\bRow (\d+):/g, (m2, n) => (MATRIX_ROW_WORDS[n - 1] ? MATRIX_ROW_WORDS[n - 1] + " row," : "row " + n + ",")) + ". end of matrix.");
        // L (RA-164, register 63, L7; RA-166, L9): a lone "a" straight after a number. A capital "A," where it ends the maths, "a," where
        // words follow it. Last, so it sees the final words.
        // RA-170 (L12): a capital A with no comma before any follower that is not an operator word or a label placeholder.
        const keepsComma = (word) => NUMBER_THEN_A_OPERATOR_WORDS.includes(word.replace(/,+$/, "")) || labels.some((l) => l.token === word);
        speech = speech
            .replace(NUMBER_THEN_A_END, NUMBER_THEN_A_END_SPOKEN)
            .replace(NUMBER_THEN_A_BEFORE_WORD, (match, digit, next) => (keepsComma(next) ? match : digit + " A "))
            .replace(NUMBER_THEN_A, NUMBER_THEN_A_SPOKEN);
        return speech;
    }

    // RA-185 (register 63, S3, 2.8) unitsTimes: a number straight before a typed unit note with a script (9.8 \text{m s}^{-2}) says no
    // "times". An empty note after the number stops SRE putting its invisible times there. A unit with no script already reads right.
    function speakUnitsWithoutTimes(root) {
        Array.from(root.querySelectorAll("mn")).forEach((num) => {
            let next = num.nextElementSibling;
            while (next && (next.localName === "mspace" || (next.localName === "mstyle" && next.children.length === 1 && next.children[0].localName === "mspace"))) next = next.nextElementSibling;
            if (!next) return;
            const scripted = SCRIPT_ELEMENTS.includes(next.localName) && next.children[0] && next.children[0].localName === "mtext";
            if (next.localName !== "mtext" && !scripted) return;
            num.after(mathElement("mtext", ""));
        });
    }

    // RA-185 (register 63, S3, 12.1) given: the vertical bar inside P(...) (or p, Pr) says "given", not "divides". Only a bar between
    // round brackets that follow one of those names; a bar elsewhere (a divides b, |x|, a set-builder bar) and E[X | Y] are left.
    function speakGivenBars(root) {
        Array.from(root.querySelectorAll("mo")).filter((mo) => VERTICAL_BARS.includes(mo.textContent.trim())).forEach((bar) => {
            // The bar may sit in an mrow of its own, and the page's MathML adds one more bracket mrow: climb until an ancestor has both brackets.
            let spot = bar;
            let open = null;
            let close = null;
            while (spot && !(open && close)) {
                open = spot.previousElementSibling;
                while (open && open.textContent.trim() !== "(") open = open.previousElementSibling;
                close = spot.nextElementSibling;
                while (close && close.textContent.trim() !== ")") close = close.nextElementSibling;
                if (open && close) break;
                spot = spot.parentNode && spot.parentNode.localName === "mrow" ? spot.parentNode : null;
            }
            if (!spot || !open || !close) return;
            let named = open;
            while (named && !named.previousElementSibling && named.parentNode && named.parentNode.localName === "mrow") named = named.parentNode;
            let name = named ? named.previousElementSibling : null;
            while (name && name.textContent.trim() === FUNCTION_APPLICATION) name = name.previousElementSibling;
            if (!name || !["mi", "mo"].includes(name.localName) || !PROBABILITY_NAMES.includes(name.textContent.trim())) return;
            const target = bar.parentNode && bar.parentNode.localName === "mrow" && bar.parentNode.children.length === 1 ? bar.parentNode : bar;
            target.replaceWith(mathElement("mtext", GIVEN_WORD));
        });
    }

    // Q2 (RA-160 arm B2): an equation that ends in a box says "Q.E.D.". A box after an operator or relation word ("3 plus box") is a
    // blank to fill in and is left as it was.
    function speakBoxEnding(speech) {
        if (!BOX_TAIL.test(speech)) return speech;
        const before = speech.replace(BOX_TAIL, "").trim();
        if (BOX_AFTER_OPERATOR.test(before)) return speech;
        // RA-164 (Q): a comma pause before it; after a comma already there (rule L's, "4, a,") a space only.
        return (before ? before + (before.endsWith(",") ? " " : BOX_PAUSE) : "") + BOX_SPOKEN;
    }

    // ClearSpeak says an upright capital Delta "triangle"; the italic capital Delta
    // is spoken "Delta" (measured, SRE in the export's MathJax).
    function nameCapitalDelta(root) {
        root.querySelectorAll("mi").forEach((mi) => {
            if (mi.textContent !== CAPITAL_DELTA) return;
            mi.textContent = ITALIC_CAPITAL_DELTA;
            mi.removeAttribute("mathvariant");
        });
    }

    // A display's equation numbers and tags live in <mlabeledtr> rows, which ClearSpeak
    // ignores, and a one-line display is announced as "1 lines Line 1:". Speak each
    // label as "Equation N:" ahead of its line, and drop the line wrapper around a
    // one-line display. Only a display that is a sole <mtable> is touched, and only
    // an aligned one (displaystyle) or a labelled one, never a matrix. Returns the labels
    // it added, each as the placeholder word it put in and the words to say instead.
    function speakEquationNumbers(root) {
        const added = [];
        const only = root.children.length === 1 ? root.children[0] : null;
        if (!only || only.localName !== "mtable") return added;
        const rows = Array.from(only.children).filter((r) => r.localName === "mtr" || r.localName === "mlabeledtr");
        const labelled = rows.some((r) => r.localName === "mlabeledtr");
        if (!rows.length || !(labelled || only.getAttribute("displaystyle") === "true")) return added;

        // "(1)" -> "Equation 1:", "(P)" -> "Equation P:". Empty label: say nothing. The
        // placeholder is letters only (the n-th one is "equationlabelb" and so on), which
        // SRE reads out as one word and leaves alone.
        const labelOf = (row) => {
            if (row.localName !== "mlabeledtr") return "";
            const text = row.children[0].textContent.trim().replace(/^\((.*)\)$/, "$1").trim();
            if (!text) return "";
            const letters = added.length.toString(26).replace(/[0-9a-p]/g, (d) => String.fromCharCode(97 + parseInt(d, 26)));
            const token = "equationlabel" + letters;
            added.push({ token, spoken: "Equation " + text + ":" });
            return token;
        };
        const cellsOf = (row) => Array.from(row.children).slice(row.localName === "mlabeledtr" ? 1 : 0);

        if (rows.length === 1) {
            const label = labelOf(rows[0]);
            const parts = [];
            if (label) parts.push(mathElement("mtext", label));
            cellsOf(rows[0]).forEach((cell) => parts.push(...Array.from(cell.childNodes)));
            only.replaceWith(...parts);
            return added;
        }
        rows.forEach((row) => {
            if (row.localName !== "mlabeledtr") return;
            const label = labelOf(row);
            const cells = cellsOf(row);
            if (label && cells.length) cells[0].insertBefore(mathElement("mtext", label), cells[0].firstChild);
            const plain = mathElement("mtr");
            cells.forEach((cell) => plain.appendChild(cell));
            row.replaceWith(plain);
        });
        return added;
    }

    // ClearSpeak says nothing for floor or ceiling brackets around a single symbol
    // ("x" for floor x), so the brackets become words. Around anything longer it already
    // says "left floor ... right floor", and the same words are used here.
    function speakFloorsAndCeilings(root) {
        FLOOR_CEILING_BRACKETS.forEach(({ open, close, name }) => {
            Array.from(root.querySelectorAll("mo")).forEach((mo) => {
                if (mo.textContent.trim() !== open || !mo.parentNode) return;
                let depth = 1;
                for (let sib = mo.nextElementSibling; sib; sib = sib.nextElementSibling) {
                    if (sib.localName !== "mo") continue;
                    const text = sib.textContent.trim();
                    if (text === open) depth++;
                    if (text === close) depth--;
                    if (depth) continue;
                    mo.replaceWith(mathElement("mtext", "left " + name));
                    sib.replaceWith(mathElement("mtext", "right " + name));
                    return;
                }
            });
        });
    }

    // MathJax writes \binom{n}{k} as "(" + a fraction with no rule + ")", which ClearSpeak
    // reads as a column matrix. Say "n choose k"; an operand of more than one symbol is
    // bracketed so the listener can tell where it ends.
    function speakBinomials(root) {
        const operand = (el) => {
            if (el.localName !== "mrow" || el.children.length < 2) return el;
            const wrapped = mathElement("mrow");
            wrapped.append(mathElement("mo", "("), el, mathElement("mo", ")"));
            return wrapped;
        };
        Array.from(root.querySelectorAll("mfrac")).forEach((frac) => {
            if (frac.getAttribute("linethickness") !== "0" || frac.children.length !== 2) return;
            const before = frac.previousElementSibling;
            const after = frac.nextElementSibling;
            if (!before || !after || before.textContent.trim() !== "(" || after.textContent.trim() !== ")") return;
            const spoken = mathElement("mrow");
            const [top, bottom] = Array.from(frac.children);
            spoken.append(operand(top), mathElement("mtext", "choose"), operand(bottom));
            before.replaceWith(spoken);
            frac.remove();
            after.remove();
        });
    }

    // A degree sign is a superscript holding only a ring (^\circ, ^{\circ}), which ClearSpeak
    // reads "raised to the composed with power". The superscript becomes the degree sign
    // standing beside its base, and ClearSpeak then says "degree" or "degrees" itself.
    // A ring that is not alone in a superscript (x^{\circ 2}), a subscript, or a bare ring
    // (function composition, f \circ g) is left as it was.
    function speakDegrees(root) {
        Array.from(root.querySelectorAll("msup")).forEach((sup) => {
            if (sup.children.length !== 2) return;
            const [base, script] = Array.from(sup.children);
            const rings = script.localName === "mo" ? [script] : Array.from(script.querySelectorAll("mo"));
            const onlyRing = script.localName === "mo" || (script.localName === "mrow" && script.children.length === 1);
            if (!onlyRing || rings.length !== 1 || !DEGREE_RING_SIGNS.includes(rings[0].textContent.trim())) return;
            sup.replaceWith(base, mathElement("mo", DEGREE_SIGN));
        });
    }

    // Is this MathML element a vector: an arrow or hat over something (\vec, \overrightarrow,
    // \hat), a bold letter (\mathbf, \boldsymbol), or nabla? A subscript, superscript or
    // under/over script of one still is (\vec{s}_{1}), and so is an mrow holding only one.
    function isVectorMarked(el) {
        const base = el.children[0];
        if (el.localName === "mover") {
            const accent = el.children[1];
            if (accent && accent.localName === "mo" && VECTOR_ACCENTS.includes(accent.textContent.trim())) return true;
            return !!base && isVectorMarked(base);
        }
        if (el.localName === "mi" || el.localName === "mo") {
            return VECTOR_BOLD_VARIANTS.includes(el.getAttribute("mathvariant")) || el.textContent.trim() === NABLA;
        }
        if (VECTOR_SCRIPT_ELEMENTS.includes(el.localName)) return !!base && isVectorMarked(base);
        if (el.localName === "mrow") return el.children.length === 1 && isVectorMarked(base);
        return false;
    }

    // ClearSpeak reads a dot operator "times" (\vec{a} \cdot \vec{b}: "a right arrow times b right
    // arrow"). A dot with a vector on EITHER side is a dot product, so the operator becomes the word
    // "dot" and ClearSpeak reads the rest as it did. On the right a leading differential d is skipped
    // (\vec{E} \cdot d \vec{A}). A dot between plain numbers or letters, every cross product (\times)
    // and an ellipsis (\cdots, a different character) are left as they were.
    function speakDotProducts(root) {
        Array.from(root.querySelectorAll("mo"))
            .filter((mo) => DOT_OPERATORS.includes(mo.textContent.trim()))
            .forEach((mo) => {
                const left = mo.previousElementSibling;
                let right = mo.nextElementSibling;
                if (right && right.localName === "mi" && right.textContent.trim() === DIFFERENTIAL_D) right = right.nextElementSibling;
                if (!(left && isVectorMarked(left)) && !(right && isVectorMarked(right))) return;
                mo.replaceWith(mathElement("mtext", DOT_WORD));
            });
    }

    // The logical-not sign is an identifier (or an operator) that SRE reads "normal not sign", with an invisible
    // "times" before a bracket. It becomes the word "not".
    function speakNotSigns(root) {
        Array.from(root.querySelectorAll("mi, mo"))
            .filter((el) => el.textContent.trim() === NOT_SIGN)
            .forEach((el) => el.replaceWith(mathElement("mtext", NOT_WORD)));
    }

    // The slanted less-or-equal and greater-or-equal signs are read "slanted equals"; the plain signs say
    // "is less than or equal to". The operator takes the plain sign.
    function speakSlantedComparisons(root) {
        Array.from(root.querySelectorAll("mo")).forEach((mo) => {
            const plain = SLANTED_COMPARISONS[mo.textContent.trim()];
            if (plain) mo.textContent = plain;
        });
    }

    // SRE reads the word "Tr" in a typed note as the function trace. The word (whole word only: "Track" is left)
    // is spelled as the two letters.
    function speakTraceInNotes(root) {
        Array.from(root.querySelectorAll("mtext")).forEach((note) => {
            const spelled = note.textContent.replace(TRACE_WORD, TRACE_SPELLED);
            if (spelled !== note.textContent) note.textContent = spelled;
        });
    }

    // SRE speaks a full stop in a typed note as the word "period". One after a letter before a space, a bracket or
    // the end ("(Commut.)"), and the one that ends the note ("lines 2,4."), are dropped.
    function speakNoteFullStops(root) {
        Array.from(root.querySelectorAll("mtext")).forEach((note) => {
            const tidied = note.textContent.replace(STOP_AFTER_LETTER, "").replace(STOP_ENDING_NOTE, "");
            if (tidied !== note.textContent) note.textContent = tidied;
        });
    }

    // Each line of an aligned display that starts with "&" has an empty first cell, which SRE reads "blank" at the
    // start of every line. That cell is removed. A matrix and a plain array are not displaystyle, so their empty
    // cells keep "blank", which marks a real empty entry.
    function dropEmptyAlignedCells(root) {
        Array.from(root.querySelectorAll("mtable"))
            .filter((table) => table.getAttribute(ALIGNED_DISPLAY) === "true")
            .forEach((table) => {
                Array.from(table.children).forEach((row) => {
                    if (row.localName !== "mtr" || row.children.length < 2) return;
                    const first = row.children[0];
                    if (first.localName !== "mtd" || first.textContent.trim() || first.children.length) return;
                    first.remove();
                });
            });
    }

    // Each implication arrow (long and short) is read "right double arrow" and so on. In an operator it becomes the word a
    // mathematician says: "implies", "is implied by" or "if and only if". An arrow typed inside a note (\text{so ⇒}) is
    // text, not an operator, and is left as it was. This replaces the older helper that only turned the long arrow into the
    // short one (RA-65).
    function speakImplicationArrows(root) {
        Array.from(root.querySelectorAll("mo")).forEach((mo) => {
            const word = ARROW_WORDS[mo.textContent.trim()];
            if (word) mo.replaceWith(mathElement("mtext", word));
        });
    }

    // A typed ampersand (\&) is read "ampersand"; a logical-and sign (∧) is read "and". Both become the spoken ", and," (RA-120):
    // the sign is an identifier or an operator, one inside a typed note is left alone. Each is replaced by its own placeholder
    // word, and the labels it adds say what restoreLabels puts in its place. `labels` is the array forSpeech is building.
    function speakAndSigns(root, labels) {
        Array.from(root.querySelectorAll("mi, mo"))
            .filter((el) => AND_SIGNS.includes(el.textContent.trim()))
            .forEach((el) => {
                const letters = labels.filter((l) => l.attachLeft).length.toString(26).replace(/[0-9a-p]/g, (d) => String.fromCharCode(97 + parseInt(d, 26)));
                const token = AND_PAUSE_TOKEN + letters;
                labels.push({ token, spoken: AND_PAUSE_SPOKEN, attachLeft: true });
                el.replaceWith(mathElement("mtext", token));
            });
    }

    // Is this an upright element symbol: <mi mathvariant="normal"> holding a capital letter and at most one small one,
    // looking through mrows that hold only it?
    function isElementSymbol(el) {
        let e = el;
        while (e.localName === "mrow" && e.children.length === 1) e = e.children[0];
        return e.localName === "mi" && e.getAttribute("mathvariant") === UPRIGHT_VARIANT && ELEMENT_SYMBOL.test(e.textContent.trim());
    }

    // H_2O is read "H sub 2 of O" and the same water written the mhchem way "H of sub 2 O". (This comment must not spell
    // out the mhchem command: the build scans inlined scripts for it and would warn that the document contains chemistry.) Between two neighbours, the left an element symbol (or a script
    // on one) and the right an element symbol or any script, an invisible times is put in, so no "of" is said. An operator
    // beside them is never touched (a times before a "+" would turn it into "positive"), and neither is any identifier that
    // is not an upright capital: P(A), F_1 F_2, \mathrm{d}x and \mathrm{e}^x keep their words.
    function speakChemicalJuxtaposition(root) {
        [root, ...Array.from(root.querySelectorAll("mrow"))].forEach((parent) => {
            Array.from(parent.children).forEach((left) => {
                const right = left.nextElementSibling;
                if (!right || !left.parentNode) return;
                const leftIsSymbol = isElementSymbol(left) || (SCRIPT_ELEMENTS.includes(left.localName) && left.children.length > 0 && isElementSymbol(left.children[0]));
                if (!leftIsSymbol) return;
                if (!isElementSymbol(right) && !SCRIPT_ELEMENTS.includes(right.localName)) return;
                left.after(mathElement("mo", INVISIBLE_TIMES));
            });
        });
    }

    // RA-135 (register 71, ruling R30 = F2b): drop the upright marker from every <mi> holding ONE character, so SRE stops saying
    // "normal" before an upright H, d, e, Γ or unit letter. A run of upright letters (NaCl, max) never said it, a bold letter's
    // variant is "bold" and is left alone, and the page's MathML is never touched (this runs on forSpeech's copy). It MUST run
    // after speakChemicalJuxtaposition: that rule finds element symbols by this very marker, and with the marker gone first the
    // stray "of" comes back ("H sub 2 of O"; RA-133 measured it). That is why this is called last in forSpeech.
    function dropUprightMarkerOnSingleCharacters(root) {
        root.querySelectorAll("mi").forEach((mi) => {
            if (mi.getAttribute("mathvariant") !== UPRIGHT_VARIANT) return;
            if (Array.from(mi.textContent.trim()).length !== SINGLE_CHARACTER) return;
            mi.removeAttribute("mathvariant");
        });
    }

    // RA-138 (register 71, ruling R31): MathSpeak gets that one step and no other. It is the only repair that reaches MathSpeak; the
    // rest (the "not" sign, the chemistry "times" and so on) are ClearSpeak repairs and stay off here. Like forSpeech's ClearSpeak
    // path, any failure falls back to the original MathML.
    function forMathSpeak(math) {
        try {
            const copy = math.cloneNode(true);
            dropUprightMarkerOnSingleCharacters(copy);
            return { mathml: copy.outerHTML, labels: [] };
        } catch (e) {
            return { mathml: math.outerHTML, labels: [] };
        }
    }

    // The MathML handed to the Speech Rule Engine. MathSpeak gets a copy with one change, the word "normal" before a single
    // upright letter (RA-138), and is otherwise as MathJax wrote it. ClearSpeak first has twelve things put right on a COPY (the
    // page's own MathML is never touched), because its defaults lose content a
    // listener needs: a visible equation number or tag, the name "delta" (it says
    // "triangle"), floor and ceiling brackets around a single symbol, a
    // binomial (it says "the 2 by 1 column matrix n k"), a degree sign (it says
    // "raised to the composed with power"), a dot between vectors (it says
    // "times", where MathSpeak says "dot"), and five faults of handwritten maths: the
    // logical-not sign ("normal not sign", and a "times" before a bracket), the slanted
    // less-or-equal and greater-or-equal signs ("slanted equals"), a typed note's "Tr"
    // ("trace") and its full stops, the empty first cell of an aligned line ("blank"),
    // the implication arrows ("right double arrow": they say "implies", "is implied by" and "if and only if"), a typed
    // ampersand and a logical-and sign (said "and" with a pause either side, "R, and, S", RA-120), a chemical formula's stray "of" (H_2O is "H sub 2 of
    // O"), and the word "normal" before a single upright letter (RA-135, done last). The bracket and equivalence words are put right in the speech, by restoreLabels. If anything goes wrong the
    // original MathML is used, so speech is never lost to this. Returns the MathML
    // and the equation labels that were added to it (see restoreLabels).
    // `options.readAloud` (RA-161) adds the second-review wordings above, for the voice only; without it the result is what it was.
    function forSpeech(math, domain, options) {
        if (domain !== "clearspeak") return forMathSpeak(math);
        try {
            const copy = math.cloneNode(true);
            nameCapitalDelta(copy);
            const labels = speakEquationNumbers(copy);
            speakFloorsAndCeilings(copy);
            speakBinomials(copy);
            speakDegrees(copy);
            speakDotProducts(copy);
            speakNotSigns(copy);
            speakSlantedComparisons(copy);
            speakTraceInNotes(copy);
            speakNoteFullStops(copy);
            protectTypedMembershipPhrases(copy, labels);
            if (wantsReadAloud(options)) protectTypedNotes(copy, labels);
            dropEmptyAlignedCells(copy);
            speakImplicationArrows(copy);
            speakAndSigns(copy, labels);
            if (wantsReadAloud(options)) {
                speakLimits(copy, labels);
                speakVectorWords(copy, labels);
                speakTableWords(copy, labels);
                speakUnitsWithoutTimes(copy);
                speakGivenBars(copy);
            }
            speakChemicalJuxtaposition(copy);
            dropUprightMarkerOnSingleCharacters(copy); // last: the chemistry rule above needs the marker (RA-135)
            return { mathml: copy.outerHTML, labels };
        } catch (e) {
            return { mathml: math.outerHTML, labels: [] };
        }
    }

    // SRE would read a label's own text its own way ("Equation cap P", and a ":" as the
    // word "colon"), so a label goes into the MathML as a plain placeholder word and the
    // real "Equation P:" replaces that word in the speech afterwards.
    //
    // It also puts SRE's ClearSpeak words right in the speech (RA-94): round brackets, square brackets and the equivalence
    // sign (SPEECH_WORDS). That happens only when the caller names the domain and it is ClearSpeak, so a caller that passes
    // none, and every MathSpeak reading, gets the speech back with the labels restored and nothing else changed.
    function restoreLabels(speech, labels, domain, options) {
        const readAloud = domain === CLEARSPEAK_DOMAIN && wantsReadAloud(options);
        // RA-147: the speech words are rewritten BEFORE the labels go back, so a typed note's own words are never rewritten.
        if (domain === CLEARSPEAK_DOMAIN) speech = speech.replace(SPEECH_WORDS_PATTERN, (word) => SPEECH_WORDS[word]);
        if (readAloud) speech = readAloudSpeech(speech, labels);
        labels.forEach(({ token, spoken, attachLeft }) => {
            // An "attachLeft" label (the pause round "and", RA-120) also takes the space before its placeholder, so its comma
            // sits on the word before it. The token is letters only, so it is safe inside a pattern.
            speech = attachLeft ? speech.replace(new RegExp("\\s*" + token), () => spoken) : speech.replace(token, () => spoken);
        });
        if (!readAloud) return speech;
        // RA-164: a pause word's own comma that landed straight after the comma rule L put there is one pause, not two.
        return speakBoxEnding(speech.replace(DOUBLED_PAUSE_AFTER_A, "$1"));
    }

    // ----- The letter a on a Google voice (register 63, L20; RA-186) -------------------------------------------------------
    // The student heard a lone letter a in maths speech as "ah" on Google UK English Female. The owner listened (L20): "ay" sounds
    // like the letter, today's words ("a", "letter A", a capital "A") do not. So on a GOOGLE English voice only, a lone a or A
    // in MATHS speech is said "ay"; every other voice, and every word of prose (the article "a", "Part a."), is left exactly as it
    // was. The decision is the voice's, taken when the utterance is made, so a reader who changes voice gets the right form on
    // the next utterance. Both pages use these functions: the export's Read Aloud (read-aloud.js) and the tools page (tts/).
    //
    //   markLoneLetters(mathsSpeech) -> mathsSpeech with LETTER_MARK straight after each lone a or A (maths speech ONLY: this is
    //     how a page keeps "this was a maths letter" through the text, because the utterance no longer knows which words were maths)
    //   stripLetterMarks(text)       -> text with every mark removed (what a page shows, searches, copies, or sends to any other engine)
    //   splitLetterMarks(text)       -> { text, letters }: the mark-free text and the ascending indices, in it, of the marked letters
    //   speakLettersAy(text, letters)-> { text, back }: each marked letter said "ay"; back(spokenIndex) gives the index in `text`
    //   isLetterAyVoice(voice)       -> true for a Google voice speaking English
    //   speakLetterMarks(text, voice)-> the utterance text: marks become "ay" on a Google voice and vanish on any other
    // A lone letter is a standalone word, a trailing comma, full stop or similar kept: "2 a, plus b" gives "2 ay, plus b".
    const LETTER_MARK = "";
    const LETTER_MARK_PATTERN = new RegExp(LETTER_MARK, "g");
    // RA-200: the "a" of our own "with a brace above" and "with a brace below" (RA-192) is a word, not a letter.
    const LONE_LETTER_PATTERN = /(^|[\s(])([aA])(?=[\s,.;:]|$)(?! brace (?:above|below)\b)/g;
    const LETTER_AY = "ay";
    const GOOGLE_VOICE_NAME = /^Google(\s|$)/;
    const ENGLISH_LANGUAGE = /^en([-_]|$)/i;

    function markLoneLetters(speech) {
        if (typeof speech !== "string") return speech;
        return speech.replace(LONE_LETTER_PATTERN, (match, lead, letter) => lead + letter + LETTER_MARK);
    }

    function stripLetterMarks(text) {
        return typeof text === "string" ? text.replace(LETTER_MARK_PATTERN, "") : text;
    }

    function splitLetterMarks(text) {
        const letters = [];
        let plain = "";
        String(text).split(LETTER_MARK).forEach((part, i) => {
            if (i > 0 && plain) letters.push(plain.length - 1);
            plain += part;
        });
        return { text: plain, letters };
    }

    function speakLettersAy(text, letters) {
        let spoken = "";
        let from = 0;
        const sorted = (letters || []).filter((at) => at >= 0 && at < text.length);
        sorted.forEach((at) => {
            spoken += text.slice(from, at) + LETTER_AY;
            from = at + 1;
        });
        spoken += text.slice(from);
        // A spoken index back to the index in the mark-free text. Each marked letter took one more character ("a" is "ay").
        const back = (spokenIndex) => {
            let shift = 0;
            for (let j = 0; j < sorted.length; j++) {
                const spokenLetter = sorted[j] + j;
                if (spokenIndex === spokenLetter + 1) return sorted[j];
                if (spokenIndex > spokenLetter + 1) shift++;
            }
            return spokenIndex - shift;
        };
        return { text: spoken, back };
    }

    function isLetterAyVoice(voice) {
        return !!voice && GOOGLE_VOICE_NAME.test(String(voice.name || "")) && ENGLISH_LANGUAGE.test(String(voice.lang || ""));
    }

    function speakLetterMarks(text, voice) {
        if (typeof text !== "string" || text.indexOf(LETTER_MARK) < 0) return text;
        if (!isLetterAyVoice(voice)) return stripLetterMarks(text);
        const split = splitLetterMarks(text);
        return speakLettersAy(split.text, split.letters).text;
    }

    return Object.freeze({
        forSpeech,
        restoreLabels,
        LETTER_MARK,
        markLoneLetters,
        stripLetterMarks,
        splitLetterMarks,
        speakLettersAy,
        isLetterAyVoice,
        speakLetterMarks,
    });
})();
