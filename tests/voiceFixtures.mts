/** Made up, in the shape of OJAD's pages. Its own are not for passing on. */

const sounds = (kana: string) => kana.match(/.[ゃゅょ]?/gu)!;

const cell = (name: string, id: number, form: number, ways: [kana: string, fall: number][]) => `<td class="katsuyo ${name}">${ways.map(([kana, fall], i) => {
  const all = sounds(kana);
  const letters = all.map((s, n) => `<span class="${n + 1 === fall ? " accent_top " : fall === 0 && n > 0 ? " accent_plain " : ""}mola_-${all.length - n}"><span class="inner">${[...s].map((c) => `<span class="char">${c}</span>`).join("")}</span></span>`).join("");
  return `<div class="katsuyo_proc"><p><span class="katsuyo_accent"><span class="accented_word">${letters}</span></span></p>
    <div class="katsuyo_proc_button clearfix"><a class="katsuyo_proc_female_button" id="${id}_${form}_${i + 1}_female" href="#"></a><a class="katsuyo_proc_male_button" id="${id}_${form}_${i + 1}_male" href="#"></a></div></div>`;
}).join("")}</td>`;

/** A page of results. */
export const ojadPageOf = (...rows: string[]) => `<div id="search_wrapper"><table>${rows.join("")}</table></div>`;

export const ojadRow = (id: number, heading: string, plain: [string, number][], masu: [string, number][]) => `<tr id="word_${id}">
  <td class="midashi"><div class="midashi_wrapper"><p class="midashi_word">${heading}</p></div></td>
  ${cell("katsuyo_jisho_js", id, 1, plain)}${cell("katsuyo_masu_js", id, 2, masu)}</tr>`;
