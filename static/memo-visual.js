(() => {
  const COLORS = {default: "#111111", gray: "#737373", blue: "#285984", green: "#326b4b", rose: "#943b59"};
  const SIZES = {small: "2", normal: "3", large: "5"};
  const colorKey = value => {
    const normalized = String(value || "").replace(/\s/g, "").toLowerCase();
    const rgb = normalized.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
    const hex = rgb ? "#" + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, "0")).join("") : normalized;
    return Object.keys(COLORS).find(key => COLORS[key] === hex || (key === "default" && hex === "#111"));
  };

  function serialize(editor) {
    const runs = [];
    function append(text, style) {
      if (!text) return;
      const last = runs[runs.length - 1];
      const key = JSON.stringify(style);
      if (last && last.key === key) last.text += text;
      else runs.push({text, style, key});
    }
    function newline() {
      if (runs.length && !runs[runs.length - 1].text.endsWith("\n")) append("\n", {});
    }
    function visit(node, inherited) {
      if (node.nodeType === 3) { append(node.nodeValue.replace(/\u00a0/g, " "), inherited); return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase();
      if (["script", "style"].includes(tag)) return;
      if (tag === "br") { append("\n", {}); return; }
      const block = ["div", "p", "li"].includes(tag);
      if (block) newline();
      const style = {...inherited};
      if (tag === "b" || tag === "strong" || /^(bold|[6-9]00)$/.test(node.style.fontWeight)) style.bold = true;
      if (node.style.fontWeight === "normal" || node.style.fontWeight === "400") style.bold = false;
      if (tag === "u" || node.style.textDecoration.includes("underline")) style.underline = true;
      const color = colorKey(node.style.color || node.getAttribute("color"));
      if (color) style.color = color;
      const size = node.getAttribute("size");
      const px = node.style.fontSize;
      if (size === "2" || px === "13px" || px === "small") style.size = "small";
      if (size === "3" || px === "16px" || px === "medium") style.size = "normal";
      if (size === "5" || px === "20px" || px === "x-large") style.size = "large";
      // Saved notes use allowlisted classes from the server renderer.
      for (const name of node.classList) {
        if (name === "note-underline") style.underline = true;
        if (name.startsWith("note-color-") && COLORS[name.slice(11)]) style.color = name.slice(11);
        if (name.startsWith("note-size-") && SIZES[name.slice(10)]) style.size = name.slice(10);
      }
      for (const child of node.childNodes) visit(child, style);
      if (block) newline();
    }
    for (const child of editor.childNodes) visit(child, {});
    // Browsers add a final line break when an editable paragraph ends.
    if (editor.lastElementChild && ["DIV", "P", "LI"].includes(editor.lastElementChild.tagName)) {
      const last = runs[runs.length - 1];
      if (last) last.text = last.text.replace(/\n$/, "");
    }
    return runs.map(({text, style}) => text.split("\n").map(line => {
      if (!line) return "";
      let result = line;
      if (style.bold) result = "**" + result + "**";
      if (style.underline) result = "[u]" + result + "[/u]";
      if (style.size) result = "[size=" + style.size + "]" + result + "[/size]";
      if (style.color) result = "[color=" + style.color + "]" + result + "[/color]";
      return result;
    }).join("\n")).join("");
  }

  function initialize(root = document) {
    root.querySelectorAll("[data-visual-note]").forEach(wrapper => {
      if (wrapper.dataset.bound) return;
      const source = wrapper.querySelector("textarea");
      const editor = wrapper.querySelector("[data-note-surface]");
      const tools = wrapper.querySelector("[data-visual-tools]");
      const feedback = wrapper.querySelector("[data-visual-feedback]");
      if (!document.execCommand) return;
      wrapper.dataset.bound = "true";
      const maximum = Number(source.dataset.maxLength) || 3000;
      const fieldId = source.id;
      source.id = fieldId + "_source";
      source.required = false;
      source.hidden = true;
      editor.querySelectorAll("span[class]").forEach(span => {
        let tag;
        if (span.classList.contains("note-underline")) tag = document.createElement("u");
        const color = Object.keys(COLORS).find(key => span.classList.contains("note-color-" + key));
        const size = Object.keys(SIZES).find(key => span.classList.contains("note-size-" + key));
        if (color || size) {
          tag = document.createElement("font");
          if (color) tag.setAttribute("color", COLORS[color]);
          if (size) tag.setAttribute("size", SIZES[size]);
        }
        if (tag) { tag.append(...span.childNodes); span.replaceWith(tag); }
      });
      editor.id = fieldId;
      editor.hidden = false;
      editor.contentEditable = "true";
      editor.setAttribute("role", "textbox");
      editor.setAttribute("aria-multiline", "true");
      editor.setAttribute("aria-labelledby", fieldId + "_label");
      editor.setAttribute("aria-describedby", fieldId + "_hint " + fieldId + "_errors");
      tools.hidden = false;
      wrapper.querySelector("[data-visual-hint]").hidden = false;
      let savedRange = null;
      let dirty = false;
      function remember() {
        if (document.activeElement !== editor) return;
        const selection = window.getSelection();
        if (selection.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) savedRange = selection.getRangeAt(0).cloneRange();
      }
      document.addEventListener("selectionchange", remember);
      editor.addEventListener("keyup", remember);
      editor.addEventListener("mouseup", remember);
      tools.addEventListener("pointerdown", remember);
      const sync = () => {
        if (dirty) source.value = serialize(editor);
        const error = !editor.textContent.trim() ? "기억할 내용을 입력해 주세요." :
          Array.from(source.value).length > maximum ? "서식을 포함해 " + maximum.toLocaleString() + "자까지 저장할 수 있어요. 내용을 조금 줄여 주세요." : "";
        feedback.textContent = error;
        editor.setAttribute("aria-invalid", String(Boolean(error)));
        return !error;
      };
      editor.addEventListener("input", () => {
        dirty = true;
        sync();
        source.dispatchEvent(new Event("input", {bubbles: true}));
      });
      editor.addEventListener("paste", event => {
        event.preventDefault();
        document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
      });
      // Keep pasted/dropped HTML out of the editor, including remote images.
      editor.addEventListener("drop", event => event.preventDefault());
      const apply = (command, value) => {
        if (!savedRange || savedRange.collapsed || !editor.contains(savedRange.commonAncestorContainer)) {
          feedback.textContent = "꾸밀 글자를 먼저 선택해 주세요.";
          editor.focus();
          return;
        }
        editor.focus();
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(savedRange);
        document.execCommand("styleWithCSS", false, false);
        document.execCommand(command, false, value);
        dirty = true;
        sync();
        remember();
        source.dispatchEvent(new Event("input", {bubbles: true}));
      };
      tools.querySelectorAll("button").forEach(button => {
        button.addEventListener("mousedown", event => event.preventDefault());
        button.addEventListener("click", () => apply(button.dataset.command));
      });
      tools.querySelector("[data-visual-color]").addEventListener("change", event => {
        if (event.target.value) apply("foreColor", COLORS[event.target.value]);
        event.target.value = "";
      });
      tools.querySelector("[data-visual-size]").addEventListener("change", event => {
        if (event.target.value) apply("fontSize", SIZES[event.target.value]);
        event.target.value = "";
      });
      editor.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && ["b", "u"].includes(event.key.toLowerCase())) {
          event.preventDefault();
          remember();
          apply(event.key.toLowerCase() === "b" ? "bold" : "underline");
        }
      });
      source.form.addEventListener("submit", event => {
        if (!sync()) { event.preventDefault(); editor.focus(); }
      });
    });
  }
  if (typeof module !== "undefined") module.exports = {serialize, colorKey};
  if (typeof document !== "undefined") initialize();
})();
