// The 66 books: [name, short label for the grid, USFM code, category]
// Categories drive the colour of each tile in the book picker.
const CATS = {
  law:      { label: 'Law' },
  history:  { label: 'History' },
  wisdom:   { label: 'Poetry & Wisdom' },
  major:    { label: 'Major Prophets' },
  minor:    { label: 'Minor Prophets' },
  gospel:   { label: 'Gospels' },
  acts:     { label: 'Acts' },
  paul:     { label: "Paul's Letters" },
  general:  { label: 'General Letters' },
  prophecy: { label: 'Prophecy' },
};

const BOOKS = [
  ['Genesis','Gen','GEN','law'],['Exodus','Exod','EXO','law'],['Leviticus','Lev','LEV','law'],
  ['Numbers','Num','NUM','law'],['Deuteronomy','Deut','DEU','law'],
  ['Joshua','Josh','JOS','history'],['Judges','Judg','JDG','history'],['Ruth','Ruth','RUT','history'],
  ['1 Samuel','1 Sam','1SA','history'],['2 Samuel','2 Sam','2SA','history'],
  ['1 Kings','1 Kgs','1KI','history'],['2 Kings','2 Kgs','2KI','history'],
  ['1 Chronicles','1 Chr','1CH','history'],['2 Chronicles','2 Chr','2CH','history'],
  ['Ezra','Ezra','EZR','history'],['Nehemiah','Neh','NEH','history'],['Esther','Esth','EST','history'],
  ['Job','Job','JOB','wisdom'],['Psalms','Ps','PSA','wisdom'],['Proverbs','Prov','PRO','wisdom'],
  ['Ecclesiastes','Eccl','ECC','wisdom'],['Song of Solomon','Song','SNG','wisdom'],
  ['Isaiah','Isa','ISA','major'],['Jeremiah','Jer','JER','major'],['Lamentations','Lam','LAM','major'],
  ['Ezekiel','Ezek','EZK','major'],['Daniel','Dan','DAN','major'],
  ['Hosea','Hos','HOS','minor'],['Joel','Joel','JOL','minor'],['Amos','Amos','AMO','minor'],
  ['Obadiah','Obad','OBA','minor'],['Jonah','Jonah','JON','minor'],['Micah','Mic','MIC','minor'],
  ['Nahum','Nah','NAM','minor'],['Habakkuk','Hab','HAB','minor'],['Zephaniah','Zeph','ZEP','minor'],
  ['Haggai','Hag','HAG','minor'],['Zechariah','Zech','ZEC','minor'],['Malachi','Mal','MAL','minor'],
  ['Matthew','Matt','MAT','gospel'],['Mark','Mark','MRK','gospel'],['Luke','Luke','LUK','gospel'],
  ['John','John','JHN','gospel'],['Acts','Acts','ACT','acts'],
  ['Romans','Rom','ROM','paul'],['1 Corinthians','1 Cor','1CO','paul'],['2 Corinthians','2 Cor','2CO','paul'],
  ['Galatians','Gal','GAL','paul'],['Ephesians','Eph','EPH','paul'],['Philippians','Phil','PHP','paul'],
  ['Colossians','Col','COL','paul'],['1 Thessalonians','1 Thes','1TH','paul'],
  ['2 Thessalonians','2 Thes','2TH','paul'],['1 Timothy','1 Tim','1TI','paul'],['2 Timothy','2 Tim','2TI','paul'],
  ['Titus','Titus','TIT','paul'],['Philemon','Phlm','PHM','paul'],
  ['Hebrews','Heb','HEB','general'],['James','Jas','JAS','general'],['1 Peter','1 Pet','1PE','general'],
  ['2 Peter','2 Pet','2PE','general'],['1 John','1 Jn','1JN','general'],['2 John','2 Jn','2JN','general'],
  ['3 John','3 Jn','3JN','general'],['Jude','Jude','JUD','general'],['Revelation','Rev','REV','prophecy'],
].map(([name, abbr, code, cat], i) => ({ i, name, abbr, code, cat }));

// Chapter counts (Protestant canon), used when a translation is loaded from an online service.
const CHAPTERS = [50,40,27,36,34,24,21,4,31,24,22,25,29,36,10,13,10,42,150,31,12,8,66,52,5,48,12,14,3,9,1,4,7,3,3,3,2,14,4,28,16,24,21,28,16,16,13,6,6,4,4,5,3,6,4,3,1,13,5,5,3,5,1,1,1,22];
BOOKS.forEach((b, i) => (b.chapters = CHAPTERS[i]));
