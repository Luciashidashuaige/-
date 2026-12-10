/* 墨库书城：内置公版书籍（EPUB 文件放在 assets/books 下，可离线下载） */
const Catalog = (() => {
  const books = [
    {
      id: 'hongloumeng', title: '红楼梦', author: '曹雪芹 · 高鹗', category: '古典名著',
      file: 'assets/books/hongloumeng.epub', size: 1151583, format: 'epub',
      desc: '中国古典小说的巅峰之作，写尽贾府兴衰与人间悲欢，一部值得反复重读的巨著。'
    },
    {
      id: 'sanguoyanyi', title: '三国演义', author: '罗贯中', category: '古典名著',
      file: 'assets/books/sanguoyanyi.epub', size: 974419, format: 'epub',
      desc: '汉末群雄逐鹿，权谋、忠义与英雄气概交织的章回体历史演义。'
    },
    {
      id: 'xiyouji', title: '西游记', author: '吴承恩', category: '古典名著',
      file: 'assets/books/xiyouji.epub', size: 1147789, format: 'epub',
      desc: '唐僧师徒西天取经，历经九九八十一难，神魔世界里的浪漫奇想。'
    },
    {
      id: 'shuihuzhuan', title: '水浒传', author: '施耐庵', category: '古典名著',
      file: 'assets/books/shuihuzhuan.epub', size: 801470, format: 'epub',
      desc: '一百零八位好汉聚义梁山，快意恩仇，写尽江湖与庙堂。'
    },
    {
      id: 'pride-and-prejudice', title: '傲慢与偏见', author: '简·奥斯汀', category: '世界文学',
      file: 'assets/books/pride-and-prejudice.epub', size: 609131, format: 'epub',
      desc: '伊丽莎白与达西的偏见与心动，两百年来最动人的英式爱情经典。'
    },
    {
      id: 'alice', title: '爱丽丝梦游仙境', author: '刘易斯·卡罗尔', category: '世界文学',
      file: 'assets/books/alice.epub', size: 136759, format: 'epub',
      desc: '掉进兔子洞的午后，一场荒诞、诗性又迷人的奇遇。'
    },
    {
      id: 'sherlock', title: '福尔摩斯探案集', author: '阿瑟·柯南·道尔', category: '世界文学',
      file: 'assets/books/sherlock.epub', size: 311639, format: 'epub',
      desc: '贝克街 221B，侦探与医生的经典推理之旅，短篇探案集锦。'
    }
  ];
  const categories = ['全部', '古典名著', '世界文学'];
  return { books, categories };
})();

/* 封面配色：按书名/ID 稳定取色 */
const COVER_TONES = [
  ['#3f6b5b', '#1e3a31'],
  ['#7a5b3e', '#3d2a1c'],
  ['#4a5568', '#232a37'],
  ['#6b4f6e', '#312538'],
  ['#5c6547', '#2c3223'],
  ['#8a5b4a', '#43251d'],
  ['#3f5f74', '#1b2f3c'],
  ['#75643c', '#3a3018']
];

function toneFor(seed) {
  seed = String(seed || '');
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COVER_TONES[h % COVER_TONES.length];
}