"use strict";

(() => {
  const controls = "button:not(.theme-toggle, .hist-card, .profile-rating), label.btn";

  function addLayers(button) {
    if (button.firstElementChild?.classList.contains("neu-button-face")) return;

    const face = document.createElement("span");
    face.className = "neu-button-face";
    face.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "neu-button-label";
    label.append(...button.childNodes);
    button.append(face, label);
    button.classList.add("neu-button");
  }

  function scan(node) {
    if (!(node instanceof Element)) return;
    if (node.matches(controls)) addLayers(node);
    node.querySelectorAll(controls).forEach(addLayers);
  }

  scan(document.body);
  // Подписи и кнопки меняются при переключении языка и на шагах разбора.
  const observer = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (target instanceof Element && target.matches(controls)) addLayers(target);
      for (const node of addedNodes) scan(node);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
