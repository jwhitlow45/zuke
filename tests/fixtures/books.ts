import { writeZip } from "../../lib/zip";

/** Small books, made here so that none has to be in the repository. The text is from 銀河鉄道の夜, which is in the public domain. */

/** Only as much of a picture as says what it is and how large. */
export function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
  bytes.write("IHDR", 12, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

export const zip = (files: Record<string, string | Buffer>) => writeZip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })));

const page = (body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><style>p { color: red }</style></head><body>${body}</body></html>`;

export const EPUB = {
  mimetype: "application/epub+zip",
  "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  "OEBPS/book.opf": `<package><metadata><dc:title>銀河鉄道の夜</dc:title><dc:creator>宮沢賢治</dc:creator><dc:language>ja</dc:language></metadata>
    <manifest><item id="nav" href="nav.xhtml" properties="nav"/><item id="c" href="img/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="a" href="text/one.xhtml"/><item id="b" href="text/two%20.xhtml"/><item id="x" href="../../../etc/passwd"/></manifest>
    <spine><itemref idref="a"/><itemref idref="b"/><itemref idref="x"/></spine></package>`,
  "OEBPS/nav.xhtml": page('<nav epub:type="toc"><ol><li><a href="text/one.xhtml">一、<ruby>午后<rt>ごご</rt></ruby>の授業</a></li><li><a href="text/two%20.xhtml#three">三、家</a></li></ol></nav>'),
  "OEBPS/img/cover.png": png(600, 800),
  "OEBPS/text/one.xhtml": page(`<h2>一、<ruby>午后<rt>ごご</rt></ruby>の授業</h2><p>　先生は、<ruby><rb>黒</rb><rb>板</rb><rt>こく</rt><rt>ばん</rt></ruby>に\n吊した。</p>
    <p><br/></p><p onclick="alert(1)">カムパネルラが<script>alert("手")</script>手をあげました。&lt;b&gt;</p><img src="../img/map.svg"/><img src="../img/../img/cover.png"/>`),
  "OEBPS/text/two .xhtml": page('<p>ジョバンニは勢よく立ちあがりました。</p><h2 id="three">三、家</h2><p>「お母さん。いま帰ったよ。」</p>'),
  "OEBPS/img/map.svg": '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
};

export const mokuro = (pages: { picture: string; bubbles: [box: number[], ...lines: string[]][] }[]) => JSON.stringify({
  version: "0.2.5", title: "Ginga", title_uuid: "a", volume: "Ginga 01", volume_uuid: "b",
  pages: pages.map(({ picture, bubbles }) => ({ version: "0.2.5", img_width: 1000, img_height: 1500, img_path: picture, blocks: bubbles.map(([box, ...lines]) => ({ box, vertical: true, font_size: 30, lines_coords: [], lines })) })),
});
export const BUBBLES = mokuro([{ picture: "p1.jpg", bubbles: [] }, { picture: "p2.jpg", bubbles: [[[500, 150, 700, 450], "今日は", "涼しいね。"], [[100, 900, 1300, 1200], "うん．．．"]] }]);
