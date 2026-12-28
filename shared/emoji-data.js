// Bundled local emoji dataset. No network, no CDN, no script. Rendered with the system emoji font.
// Each entry: [emoji, name, keywords?]. The `tone` flag marks emoji that accept a skin-tone modifier.

export const QUICK_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '✅', '👀'];

export const SKIN_TONES = [
  { id: '', label: 'Default' },
  { id: '\u{1F3FB}', label: 'Light' },
  { id: '\u{1F3FC}', label: 'Medium-Light' },
  { id: '\u{1F3FD}', label: 'Medium' },
  { id: '\u{1F3FE}', label: 'Medium-Dark' },
  { id: '\u{1F3FF}', label: 'Dark' },
];

const S = (e, n, k = '') => ({ e, n, k, tone: false });
const T = (e, n, k = '') => ({ e, n, k, tone: true });

export const EMOJI_CATEGORIES = [
  {
    id: 'smileys', label: 'Smileys',
    emojis: [
      S('😀', 'grinning face', 'happy smile'), S('😃', 'smiling face big eyes', 'happy'), S('😄', 'grinning face smiling eyes', 'happy laugh'),
      S('😁', 'beaming face', 'grin'), S('😆', 'grinning squinting face', 'laugh'), S('😂', 'face with tears of joy', 'laugh funny lol'),
      S('🤣', 'rolling on the floor laughing', 'lol rofl'), S('😊', 'smiling face smiling eyes', 'blush'), S('😇', 'smiling face halo', 'angel'),
      S('🙂', 'slightly smiling face', 'smile'), S('😉', 'winking face', 'wink'), S('😍', 'smiling face heart eyes', 'love'),
      S('🥰', 'smiling face hearts', 'love'), S('😘', 'face blowing kiss', 'kiss'), S('😋', 'face savoring food', 'yum'),
      S('😎', 'smiling face sunglasses', 'cool'), S('🤩', 'star-struck', 'wow'), S('🥳', 'partying face', 'party'),
      S('😏', 'smirking face', 'smirk'), S('😒', 'unamused face', 'meh'), S('😞', 'disappointed face', 'sad'),
      S('😔', 'pensive face', 'sad'), S('😟', 'worried face', 'worry'), S('😢', 'crying face', 'sad cry'),
      S('😭', 'loudly crying face', 'sob cry'), S('😤', 'face with steam from nose', 'angry'), S('😠', 'angry face', 'mad'),
      S('😡', 'pouting face', 'rage angry'), S('🤯', 'exploding head', 'shock'), S('😳', 'flushed face', 'embarrassed'),
      S('🥺', 'pleading face', 'please'), S('😱', 'face screaming in fear', 'shock'), S('😨', 'fearful face', 'scared'),
      S('😰', 'anxious face sweat', 'nervous'), S('😬', 'grimacing face', 'awkward'), S('🙄', 'face with rolling eyes', 'eyeroll'),
      S('😴', 'sleeping face', 'sleep'), S('🤔', 'thinking face', 'think'), S('🤗', 'hugging face', 'hug'),
      S('🤭', 'face with hand over mouth', 'oops'), S('🫡', 'saluting face', 'salute'), S('🤐', 'zipper-mouth face', 'quiet'),
      S('😷', 'face with medical mask', 'mask sick'), S('🤒', 'face with thermometer', 'sick'), S('🤮', 'face vomiting', 'sick'),
      S('🥴', 'woozy face', 'dizzy'), S('😵', 'dizzy face', 'dead'), S('🤠', 'cowboy hat face', 'cowboy'),
    ],
  },
  {
    id: 'people', label: 'People',
    emojis: [
      T('👍', 'thumbs up', 'yes ok like approve'), T('👎', 'thumbs down', 'no dislike'), T('👌', 'OK hand', 'okay'),
      T('👏', 'clapping hands', 'applause'), T('🙌', 'raising hands', 'hooray'), T('🙏', 'folded hands', 'please thanks pray'),
      T('👋', 'waving hand', 'hello hi bye'), T('🤝', 'handshake', 'deal'), T('💪', 'flexed biceps', 'strong'),
      T('🫶', 'heart hands', 'love'), T('👊', 'oncoming fist', 'fist bump'), T('✌️', 'victory hand', 'peace'),
      T('🤞', 'crossed fingers', 'luck'), T('🤟', 'love-you gesture', 'love'), T('🤘', 'sign of the horns', 'rock'),
      T('👈', 'backhand index pointing left', 'left'), T('👉', 'backhand index pointing right', 'right'), T('👆', 'backhand index pointing up', 'up'),
      T('👇', 'backhand index pointing down', 'down'), T('☝️', 'index pointing up', 'point'), T('🖐️', 'hand with fingers splayed', 'hand'),
      T('✋', 'raised hand', 'stop'), T('🫰', 'finger heart', 'love money'), T('🫱', 'rightwards hand', 'hand'),
      T('🧑‍💻', 'technologist', 'developer coder'), T('👩‍💻', 'woman technologist', 'developer coder'), T('👨‍💻', 'man technologist', 'developer coder'),
      T('🧑‍🚒', 'firefighter', 'fire'), T('🧑‍🔧', 'mechanic', 'fix'), T('🕵️', 'detective', 'investigate'),
      T('👮', 'police officer', 'police'), T('🦸', 'superhero', 'hero'), T('🧙', 'mage', 'wizard'),
      T('👷', 'construction worker', 'build'), T('🫂', 'people hugging', 'hug'), T('👥', 'busts in silhouette', 'people team'),
      T('🙋', 'person raising hand', 'question'), T('🙆', 'person gesturing OK', 'ok'), T('🙅', 'person gesturing no', 'no'),
      T('💁', 'person tipping hand', 'info'), T('🤷', 'person shrugging', 'shrug'), T('🤦', 'person facepalming', 'facepalm'),
      T('🧘', 'person in lotus position', 'calm yoga'), T('🚶', 'person walking', 'walk'), T('🏃', 'person running', 'run'),
    ],
  },
  {
    id: 'animals', label: 'Animals',
    emojis: [
      S('🐶', 'dog face', 'puppy'), S('🐱', 'cat face', 'kitty'), S('🐭', 'mouse face', 'mouse'), S('🐹', 'hamster', 'pet'),
      S('🐰', 'rabbit face', 'bunny'), S('🦊', 'fox', 'fox face'), S('🐻', 'bear', 'bear face'), S('🐼', 'panda', 'panda face'),
      S('🐨', 'koala', 'koala face'), S('🐯', 'tiger face', 'tiger'), S('🦁', 'lion', 'lion face'), S('🐮', 'cow face', 'cow'),
      S('🐷', 'pig face', 'pig'), S('🐸', 'frog', 'frog face'), S('🐵', 'monkey face', 'monkey'), S('🙈', 'see-no-evil monkey', 'monkey'),
      S('🙉', 'hear-no-evil monkey', 'monkey'), S('🙊', 'speak-no-evil monkey', 'monkey'), S('🐔', 'chicken', 'hen'), S('🐧', 'penguin', 'bird'),
      S('🐦', 'bird', 'tweet'), S('🦆', 'duck', 'bird'), S('🦅', 'eagle', 'bird'), S('🦉', 'owl', 'bird'),
      S('🐺', 'wolf', 'howl'), S('🐗', 'boar', 'pig'), S('🐴', 'horse face', 'horse'), S('🦄', 'unicorn', 'horse'),
      S('🐝', 'honeybee', 'bee bug'), S('🪲', 'beetle', 'bug'), S('🦋', 'butterfly', 'bug'), S('🐌', 'snail', 'slow'),
      S('🐞', 'lady beetle', 'bug'), S('🐢', 'turtle', 'slow'), S('🐍', 'snake', 'reptile'), S('🐙', 'octopus', 'sea'),
      S('🦑', 'squid', 'sea'), S('🦀', 'crab', 'sea'), S('🐠', 'tropical fish', 'fish'), S('🐟', 'fish', 'sea'),
      S('🐬', 'dolphin', 'sea'), S('🐳', 'spouting whale', 'sea'), S('🦈', 'shark', 'sea'), S('🐊', 'crocodile', 'reptile'),
      S('🦖', 'T-rex', 'dinosaur'), S('🐘', 'elephant', 'big'), S('🦒', 'giraffe', 'tall'), S('🐕', 'dog', 'puppy'),
    ],
  },
  {
    id: 'food', label: 'Food',
    emojis: [
      S('🍏', 'green apple', 'fruit'), S('🍎', 'red apple', 'fruit'), S('🍐', 'pear', 'fruit'), S('🍊', 'tangerine', 'orange fruit'),
      S('🍋', 'lemon', 'fruit'), S('🍌', 'banana', 'fruit'), S('🍉', 'watermelon', 'fruit'), S('🍇', 'grapes', 'fruit'),
      S('🍓', 'strawberry', 'fruit'), S('🫐', 'blueberries', 'fruit'), S('🍒', 'cherries', 'fruit'), S('🍑', 'peach', 'fruit'),
      S('🥭', 'mango', 'fruit'), S('🍍', 'pineapple', 'fruit'), S('🥥', 'coconut', 'fruit'), S('🥝', 'kiwi fruit', 'fruit'),
      S('🍅', 'tomato', 'vegetable'), S('🥑', 'avocado', 'fruit'), S('🥦', 'broccoli', 'vegetable'), S('🥕', 'carrot', 'vegetable'),
      S('🌽', 'ear of corn', 'vegetable'), S('🍞', 'bread', 'toast'), S('🥐', 'croissant', 'bread'), S('🥯', 'bagel', 'bread'),
      S('🍔', 'hamburger', 'burger'), S('🍟', 'french fries', 'fries'), S('🍕', 'pizza', 'slice'), S('🌭', 'hot dog', 'sausage'),
      S('🌮', 'taco', 'mexican'), S('🌯', 'burrito', 'wrap'), S('🍜', 'steaming bowl', 'noodles ramen'), S('🍣', 'sushi', 'fish'),
      S('🍚', 'cooked rice', 'rice'), S('🍦', 'soft ice cream', 'dessert'), S('🍩', 'doughnut', 'donut'), S('🍪', 'cookie', 'biscuit'),
      S('🎂', 'birthday cake', 'cake party'), S('🍰', 'shortcake', 'cake'), S('🍫', 'chocolate bar', 'sweet'), S('🍿', 'popcorn', 'movie'),
      S('☕', 'hot beverage', 'coffee tea'), S('🍵', 'teacup without handle', 'tea'), S('🧋', 'bubble tea', 'boba'), S('🥤', 'cup with straw', 'drink'),
      S('🍺', 'beer mug', 'drink'), S('🍻', 'clinking beer mugs', 'cheers'), S('🥂', 'clinking glasses', 'cheers'), S('🍷', 'wine glass', 'drink'),
    ],
  },
  {
    id: 'activities', label: 'Activities',
    emojis: [
      S('⚽', 'soccer ball', 'football sport'), S('🏀', 'basketball', 'sport'), S('🏈', 'american football', 'sport'), S('⚾', 'baseball', 'sport'),
      S('🎾', 'tennis', 'sport'), S('🏐', 'volleyball', 'sport'), S('🏉', 'rugby football', 'sport'), S('🎱', 'pool 8 ball', 'billiard'),
      S('🏓', 'ping pong', 'table tennis'), S('🏸', 'badminton', 'sport'), S('🥊', 'boxing glove', 'box'), S('🥋', 'martial arts uniform', 'karate'),
      S('⛳', 'flag in hole', 'golf'), S('🏹', 'bow and arrow', 'archery'), S('🎣', 'fishing pole', 'fish'), S('🤿', 'diving mask', 'snorkel'),
      S('🎽', 'running shirt', 'run'), S('🛹', 'skateboard', 'skate'), S('🛼', 'roller skate', 'skate'), S('🎿', 'skis', 'ski'),
      S('🏂', 'snowboarder', 'snow'), S('🏋️', 'person lifting weights', 'gym'), S('🚴', 'person biking', 'bike cycle'), S('🧗', 'person climbing', 'climb'),
      S('🎯', 'direct hit', 'target bullseye'), S('🎮', 'video game', 'gaming controller'), S('🕹️', 'joystick', 'gaming'), S('🎲', 'game die', 'dice'),
      S('🧩', 'puzzle piece', 'jigsaw'), S('🎨', 'artist palette', 'art paint'), S('🎭', 'performing arts', 'theater'), S('🎬', 'clapper board', 'movie film'),
      S('🎤', 'microphone', 'sing karaoke'), S('🎧', 'headphone', 'music audio'), S('🎸', 'guitar', 'music'), S('🎹', 'musical keyboard', 'piano'),
      S('🥁', 'drum', 'music'), S('🎺', 'trumpet', 'music'), S('🏆', 'trophy', 'win award'), S('🥇', '1st place medal', 'gold win'),
      S('🏅', 'sports medal', 'award'), S('🎉', 'party popper', 'celebrate tada'), S('🎊', 'confetti ball', 'party'), S('🎈', 'balloon', 'party'),
    ],
  },
  {
    id: 'travel', label: 'Travel',
    emojis: [
      S('🚗', 'automobile', 'car red'), S('🚕', 'taxi', 'car'), S('🚙', 'sport utility vehicle', 'car'), S('🚌', 'bus', 'vehicle'),
      S('🚎', 'trolleybus', 'bus'), S('🏎️', 'racing car', 'fast'), S('🚓', 'police car', 'police'), S('🚑', 'ambulance', 'emergency'),
      S('🚒', 'fire engine', 'fire truck'), S('🚐', 'minibus', 'van'), S('🚚', 'delivery truck', 'truck'), S('🚜', 'tractor', 'farm'),
      S('🛴', 'kick scooter', 'scooter'), S('🚲', 'bicycle', 'bike'), S('🛵', 'motor scooter', 'moped'), S('🏍️', 'motorcycle', 'motorbike'),
      S('🚂', 'locomotive', 'train steam'), S('🚄', 'high-speed train', 'train'), S('🚇', 'metro', 'subway'), S('🚉', 'station', 'train'),
      S('✈️', 'airplane', 'plane flight'), S('🛫', 'airplane departure', 'takeoff'), S('🛬', 'airplane arrival', 'landing'), S('🚁', 'helicopter', 'copter'),
      S('🚀', 'rocket', 'launch ship'), S('🛸', 'flying saucer', 'ufo'), S('🚢', 'ship', 'boat'), S('⛵', 'sailboat', 'boat sail'),
      S('🏠', 'house', 'home'), S('🏢', 'office building', 'work'), S('🏥', 'hospital', 'medical'), S('🏦', 'bank', 'money'),
      S('🏰', 'castle', 'fortress'), S('⛺', 'tent', 'camp'), S('🏝️', 'desert island', 'beach'), S('🏔️', 'snow-capped mountain', 'mountain'),
      S('🌋', 'volcano', 'mountain'), S('🗺️', 'world map', 'map'), S('🧭', 'compass', 'direction'), S('🏕️', 'camping', 'tent'),
      S('🌉', 'bridge at night', 'bridge'), S('🗽', 'Statue of Liberty', 'new york'), S('🗼', 'Tokyo tower', 'japan'), S('🧳', 'luggage', 'travel bag'),
    ],
  },
  {
    id: 'objects', label: 'Objects',
    emojis: [
      S('💻', 'laptop', 'computer'), S('🖥️', 'desktop computer', 'monitor'), S('⌨️', 'keyboard', 'typing'), S('🖱️', 'computer mouse', 'click'),
      S('📱', 'mobile phone', 'phone'), S('☎️', 'telephone', 'phone call'), S('📞', 'telephone receiver', 'call'), S('📟', 'pager', 'beeper'),
      S('📠', 'fax machine', 'fax'), S('🔋', 'battery', 'power'), S('🔌', 'electric plug', 'power'), S('💡', 'light bulb', 'idea'),
      S('🔦', 'flashlight', 'torch'), S('🕯️', 'candle', 'light'), S('🔧', 'wrench', 'tool fix'), S('🔨', 'hammer', 'tool'),
      S('🛠️', 'hammer and wrench', 'tools'), S('⚙️', 'gear', 'settings'), S('🔩', 'nut and bolt', 'hardware'), S('🧰', 'toolbox', 'tools'),
      S('🧲', 'magnet', 'magnetic'), S('🔫', 'water pistol', 'toy'), S('🛡️', 'shield', 'security'), S('🪛', 'screwdriver', 'tool'),
      S('📦', 'package', 'box parcel'), S('📫', 'closed mailbox', 'mail'), S('📝', 'memo', 'note write'), S('📄', 'page facing up', 'document'),
      S('📊', 'bar chart', 'chart graph'), S('📈', 'chart increasing', 'graph up'), S('📉', 'chart decreasing', 'graph down'), S('📌', 'pushpin', 'pin'),
      S('📎', 'paperclip', 'attach'), S('✂️', 'scissors', 'cut'), S('📏', 'straight ruler', 'measure'), S('🔒', 'locked', 'lock security'),
      S('🔓', 'unlocked', 'open lock'), S('🔑', 'key', 'access'), S('🗝️', 'old key', 'access'), S('💰', 'money bag', 'cash'),
      S('💳', 'credit card', 'pay'), S('🧾', 'receipt', 'bill'), S('⏰', 'alarm clock', 'time'), S('⌛', 'hourglass done', 'time'),
      S('📅', 'calendar', 'date'), S('🔔', 'bell', 'notification alert'), S('🔕', 'bell with slash', 'mute'), S('🏷️', 'label', 'tag'),
    ],
  },
  {
    id: 'symbols', label: 'Symbols',
    emojis: [
      S('❤️', 'red heart', 'love'), S('🧡', 'orange heart', 'love'), S('💛', 'yellow heart', 'love'), S('💚', 'green heart', 'love'),
      S('💙', 'blue heart', 'love'), S('💜', 'purple heart', 'love'), S('🖤', 'black heart', 'love'), S('🤍', 'white heart', 'love'),
      S('💔', 'broken heart', 'sad love'), S('💯', 'hundred points', '100 perfect'), S('✅', 'check mark button', 'done yes ok'),
      S('☑️', 'check box with check', 'done'), S('✔️', 'check mark', 'done yes'), S('❌', 'cross mark', 'no wrong'),
      S('❎', 'cross mark button', 'no'), S('➕', 'plus', 'add'), S('➖', 'minus', 'remove'), S('➗', 'divide', 'math'),
      S('✖️', 'multiply', 'times'), S('❓', 'red question mark', 'question'), S('❔', 'white question mark', 'question'), S('❗', 'red exclamation mark', 'important'),
      S('❕', 'white exclamation mark', 'important'), S('‼️', 'double exclamation mark', 'important'), S('⁉️', 'exclamation question mark', 'surprise'),
      S('⚠️', 'warning', 'alert caution'), S('🚫', 'prohibited', 'no stop'), S('⛔', 'no entry', 'stop'), S('♻️', 'recycling symbol', 'recycle'),
      S('🔄', 'counterclockwise arrows button', 'refresh sync'), S('🔁', 'repeat button', 'loop'), S('🔂', 'repeat single button', 'loop once'),
      S('▶️', 'play button', 'start'), S('⏸️', 'pause button', 'pause'), S('⏹️', 'stop button', 'stop'), S('⏭️', 'next track button', 'skip'),
      S('⏮️', 'last track button', 'back'), S('🔍', 'magnifying glass tilted left', 'search zoom'), S('🔎', 'magnifying glass tilted right', 'search'),
      S('💬', 'speech balloon', 'chat comment'), S('💭', 'thought balloon', 'think'), S('🗯️', 'right anger bubble', 'angry'),
      S('🆗', 'OK button', 'okay'), S('🆕', 'NEW button', 'new'), S('🔝', 'TOP arrow', 'top'), S('🔜', 'SOON arrow', 'soon'),
    ],
  },
  {
    id: 'flags', label: 'Flags',
    emojis: [
      S('🏁', 'chequered flag', 'finish race'), S('🚩', 'triangular flag', 'flag'), S('🎌', 'crossed flags', 'japan'),
      S('🏴', 'black flag', 'flag'), S('🏳️', 'white flag', 'flag'), S('🏳️‍🌈', 'rainbow flag', 'pride'), S('🏴‍☠️', 'pirate flag', 'skull'),
      S('🇩🇰', 'flag Denmark', 'denmark dk'), S('🇬🇧', 'flag United Kingdom', 'uk britain'), S('🇺🇸', 'flag United States', 'usa america'),
      S('🇨🇦', 'flag Canada', 'canada'), S('🇩🇪', 'flag Germany', 'germany'), S('🇫🇷', 'flag France', 'france'), S('🇪🇸', 'flag Spain', 'spain'),
      S('🇮🇹', 'flag Italy', 'italy'), S('🇳🇱', 'flag Netherlands', 'netherlands'), S('🇸🇪', 'flag Sweden', 'sweden'), S('🇳🇴', 'flag Norway', 'norway'),
      S('🇫🇮', 'flag Finland', 'finland'), S('🇯🇵', 'flag Japan', 'japan'), S('🇰🇷', 'flag South Korea', 'korea'), S('🇨🇳', 'flag China', 'china'),
      S('🇮🇳', 'flag India', 'india'), S('🇧🇷', 'flag Brazil', 'brazil'), S('🇲🇽', 'flag Mexico', 'mexico'), S('🇦🇺', 'flag Australia', 'australia'),
      S('🇳🇿', 'flag New Zealand', 'new zealand'), S('🇮🇪', 'flag Ireland', 'ireland'), S('🇵🇹', 'flag Portugal', 'portugal'), S('🇨🇭', 'flag Switzerland', 'switzerland'),
      S('🇦🇹', 'flag Austria', 'austria'), S('🇵🇱', 'flag Poland', 'poland'), S('🇺🇦', 'flag Ukraine', 'ukraine'), S('🇹🇷', 'flag Turkey', 'turkey'),
      S('🇿🇦', 'flag South Africa', 'south africa'), S('🇦🇷', 'flag Argentina', 'argentina'), S('🇨🇱', 'flag Chile', 'chile'), S('🇸🇬', 'flag Singapore', 'singapore'),
    ],
  },
];

export function applySkinTone(emoji, tone, toneSupported = false) {
  if (!tone || !toneSupported) return emoji;
  // Replace an existing modifier, or add one after the base codepoint(s).
  const base = emoji.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '');
  const first = [...base][0] || '';
  if (!first) return emoji;
  return `${first}${tone}${base.slice(first.length)}`;
}

export function searchEmojis(query, tone = '') {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (const category of EMOJI_CATEGORIES) {
    for (const item of category.emojis) {
      if (q && !`${item.n} ${item.k} ${category.label}`.toLowerCase().includes(q)) continue;
      out.push({ ...item, emoji: applySkinTone(item.e, tone, item.tone), category: category.id });
    }
  }
  return out;
}

export function findEmoji(value) {
  for (const category of EMOJI_CATEGORIES) {
    for (const item of category.emojis) {
      if (item.e === value) return item;
    }
  }
  return null;
}
