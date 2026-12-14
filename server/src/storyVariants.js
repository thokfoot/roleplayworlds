// Alternate stories that live under a curated title.
//
// A theme is the world (cast, wallpaper, roles). A story is the actual plot the
// cast plays tonight. Every title therefore has one main story plus the variants
// below, and the Master can switch between them at the start of the room.
//
// Rows are [key, title, premise, opening line] so the catalogue stays readable.

const VARIANTS = {
  'midnight-train': [
    ['wrong-berth', 'The Wrong Berth', 'Seat numbers change overnight and the passenger who is not on the list knows the most.', 'Subah 4 baje TTE ne bataya — aapki seat par koi aur booked hai. Aur woh koi abhi yahan baitha tha.'],
    ['last-stop', 'The Last Stop', 'The train halts at a station that is not on any map, and only one passenger wants to get down.', 'Announcement hui: "Agla station. Kripya koi na utre." Bahar platform par ek hi aadmi khada hai.']
  ],
  'late-night-cab': [
    ['wrong-address', 'The Wrong Address', 'The GPS drops everyone at a house where nobody has lived for years.', 'Car ek bandh ghar ke gate par ruk gayi. App kehta hai yahi drop point hai, par meter abhi bhi chal raha hai.'],
    ['toll-booth', 'Toll Booth Confession', 'One stop at a toll booth and the driver finally says why he took this route.', 'Toll par window khuli, aur driver ne paise dete waqt kaha — "Sahab, ek baat maan lijiye, maine aapko pehle bhi dekha hai."']
  ],
  'office-overtime': [
    ['missing-file', 'The Missing File', 'One file disappears between the 13th and 14th floor, and everyone had a reason to take it.', 'Presentation subah 9 baje hai. File server par hai, par folder khaali hai aur backup bhi gayab.'],
    ['audit-night', 'Audit Night', 'The auditors arrive a night early and nobody wants to be the first one asked a question.', 'Reception se call aayi — audit team aaj raat hi aa rahi hai. Teen logon ke chehre ek saath badal gaye.']
  ],
  'wedding-guest': [
    ['the-photograph', 'The Photograph', 'One old photograph changes who is allowed to stay at the wedding.', 'Ex ne photo mez par rakh di. Us photo mein shaadi wala jodi bhi hai, par teesra chehra kisi ne nahi pehchana.'],
    ['missing-bride', 'Missing Bride', 'The bride is gone twenty minutes before the pheras, and the family wants it kept quiet.', 'Makeup room khaali hai. Phone switch off hai. Pandit ji ne sirf itna kaha — "Muhurat nikal raha hai."']
  ],
  'monsoon-cafe': [
    ['last-order', 'Last Order', 'The café closes in one hour and the barista has one last table to serve.', 'Shutter aadha gira hua hai. Barista ne kaha — "Aakhri order de do, phir main sabke saamne sach bol dunga."'],
    ['wrong-number', 'Wrong Number at the Window', 'A call meant for someone else reaches the one table where everyone is listening.', 'Kisi ka phone baja. Caller ne naam liya — aur woh naam is café mein baithhe kisi ka nahi hai.']
  ],
  'haunted-haveli': [
    ['thirteen-lamps', 'Thirteen Lamps', 'Thirteen lamps burn in a courtyard where only twelve guests checked in.', 'Kaka roz terah diye jalaata hai. Aaj ginti karke dekhi — terah jal rahe hain, par mehmaan baarah hain.'],
    ['guest-register', 'The Guest Register', 'The register has one extra signature, in the handwriting of someone still in the room.', 'Register mein aaj ki entry ke neeche ek aur naam hai. Woh naam usi ki handwriting mein hai jo abhi samne baitha hai.']
  ],
  'airport-encounter': [
    ['one-seat', 'One Seat Left', 'One seat on the last flight, and four people who all need it.', 'Counter par board laga hai: 1 seat. Chaar log ek saath aage badhe hain.'],
    ['delayed-boarding', 'Delayed Boarding', 'The delay stretches to morning and the terminal starts giving up secrets.', 'Boarding 6 ghante late hai. Announcement ke baad ek passenger ne apna boarding pass phaad diya.']
  ],
  'college-reunion': [
    ['group-photo', 'The Group Photo', 'The reunion photo has one face nobody can place.', 'Group photo print hui. Us mein ek chehra aisa hai jo batch list mein nahi hai — aur woh muskura raha hai.'],
    ['hostel-key', 'The Hostel Key', 'A key returned after five years opens a room that was sealed.', 'Warden ne chabi lautayi — "Yeh tumhari thi. Kamra abhi bhi band hai."']
  ],
  'cozy-homestay': [
    ['power-cut', 'Power Cut', 'The generator dies and the guest list quietly grows by one.', 'Bijli gayi. Torch mein register khola toh aaj ki entry ne aakhri naam se pehle ek naam aur likha hai.'],
    ['extra-guest', 'The Extra Guest', 'Breakfast is laid for one more person than the house has guests.', 'Nashte mein ek extra plate lagi hai. Kisi ne usse hataya nahi.'],
    ['hill-fire', 'Hill Fire', 'A fire on the ridge cuts the only road down, and one guest wants to walk anyway.', 'Ridge par aag dikh rahi hai. Caretaker kehta hai road kal tak band rahega — ek mehmaan ne bag utha liya.']
  ],
  'film-set-backstage': [
    ['draft-seven', 'Draft Seven', 'The only person who read draft seven knows the ending is about someone real.', 'Script supervisor ne draft saat rakhi hai aur kaha — "Yeh page aaj koi shoot nahi karega."'],
    ['last-take', 'The Last Take', 'One honest take is all the director needs, and both leads are hiding the same thing.', 'Director ne sabko set se bahar bheja. Sirf do actors, ek camera, aur ek shot bacha hai.']
  ],
  'bookstore-crush': [
    ['margin-notes', 'Margin Notes', 'The notes in the margins were written by two people who never met in the shop.', 'Aaj margin mein naya note tha — "Kal 5 baje, usi shelf." Us shelf ke paas koi nahi khada tha.'],
    ['closing-week', 'Closing Week', 'The shop closes in seven days and someone is buying every copy of one book.', 'Aadmi roz aake ek hi kitaab kharidta hai. Aaj woh aakhri copy thi.']
  ],
  'cruise-deck': [
    ['the-manifest', 'The Manifest', 'The manifest lists a passenger who never boarded, and a cabin that is occupied.', 'Manifest mein ek naam hai jiska boarding scan nahi hua. Us cabin ki light abhi bhi jalti hai.'],
    ['midnight-deck', 'Midnight Deck', 'The deck empties at midnight and the cameras lose four minutes.', 'Camera footage mein 12:00 se 12:04 gayab hai. Us chaar minute mein deck par koi tha.']
  ],
  'emberfall': [
    ['ash-crown', 'The Ash Crown', 'The crown is found in the ash, and it fits someone nobody expected.', 'Court mage ne raakh se ek crown nikala. Woh teen logon ke sar par fit hua — aur ek par bilkul sahi.'],
    ['seal-hunt', 'Hunt for the Seal', 'The seal is somewhere in the palace and every faction has one hour to find it.', 'Ghadi ne ghanta baja diya. Regent ne kaha — "Ek ghante baad jo seal laayega, wahi subah tak zinda rahega."']
  ],
  'station-vega': [
    ['ninety-minutes', 'Ninety Minutes of Fuel', 'Ninety minutes of fuel, one pod, five people doing the maths out loud.', 'Fuel gauge 90 par hai. Escape pod ek hai. Engineer ne kaha — "Main hisaab kar raha hoon, tum faisla karo."'],
    ['inside-signal', 'Signal From Inside', 'The distress signal is coming from inside the hull, in a voice the crew knows.', 'Signal repeat ho raha hai. Medic ne headset utaar diya — "Yeh awaaz... yeh to hum mein se kisi ki hai."']
  ],
  'darbar-of-amber': [
    ['stolen-seal', 'The Stolen Seal', 'The seal is stolen the night before the treaty and the thief is still in the darbar.', 'Mohar ke liye sandook khaali hai. Darbar ke darwaze band kar diye gaye hain — koi bahar nahi jayega.'],
    ['treaty-night', 'Treaty Night', 'Two drafts of the treaty exist and only one of them can be signed at dawn.', 'Pandit ji ke paas do kaghaz hain. Dono par same signature, alag clauses.']
  ],
  'whispering-peepal': [
    ['second-voice', 'The Second Voice', 'The tree repeats a conversation that has not happened yet.', 'Ped ke neeche do log baat kar rahe the. Ped ne wahi baat lautayi — ek din pehle.']
  ],
  'lost-temple': [
    ['flood-line', 'The Flood Line', 'The water rises faster than the map predicted and someone moved the markers.', 'Paani nishaan se teen foot upar hai. Guide ne kaha — "Patthar hilaye gaye hain, kisi ne raasta badla hai."'],
    ['wrong-map', 'The Wrong Map', 'The map has one deliberate mistake and three people paid for it.', 'Map kholte hi guide hans pada — "Yeh naksa galat hai. Aur galat karne wala yahin khada hai."']
  ],
  'vault-12': [
    ['disarmed-alarm', 'Disarmed Alarm', 'The alarm was disarmed hours before the crew arrived.', 'Alarm panel green hai. Mastermind ne kaha — "Main aadhi raat ko aaya tha. Yeh pehle se off tha."'],
    ['six-hours', 'Six Hours to Sunrise', 'Six hours to open the vault before the bank opens and the crew starts doubting each other.', 'Chhah ghante bache hain. Safecracker ne drill neeche rakh di — "Pehle batao, plan kisne badla?"']
  ],
  'hostel-207': [
    ['leaked-paper', 'The Leaked Paper', 'The leaked paper is real, and the person who brought it wants something back.', 'Photocopy mez par hai. Jisne laayi thi woh kehti hai — "Yeh free nahi hai."'],
    ['warden-round', 'Warden Round', 'The warden announces a surprise round at the worst possible time.', 'Warden ka message aaya — "Aaj raat 11 baje round. Har kamra khula rahega."']
  ],
  'last-raid': [
    ['fifteen-minutes', 'Fifteen Minutes', 'Fifteen minutes left, one point behind, and the captain will not sit out.', 'Scoreboard par ek point ka farq hai. Captain ne ankle tape kasa aur mat par kadam rakha.'],
    ['bad-ankle', 'The Bad Ankle', 'The captain hides an injury and the substitute knows the play that would expose it.', 'Coach ne substitute ko bulaya. Usne kaha — "Sir, unka ankle... maine dekha hai."']
  ],
  'hotel-reception': [
    ['double-booking', 'Double Booked', 'One suite is booked twice and both guests hold the same confirmation number.', 'System do bookings ek hi suite par dikha raha hai. Dono ke paas same confirmation number hai — aur ek ka naam register se mit chuka hai.'],
    ['room-404', 'The Room That Is Not There', 'A guest keeps asking for a room number the hotel says does not exist.', 'Ek mehmaan chaabi maang raha hai — room 404. Register mein woh number hai hi nahi, par lift chauthi manzil par rukti zaroor hai.']
  ],
  'mountain-resort': [
    ['last-warm-room', 'The Last Warm Room', 'The heater dies at midnight and only one room stays warm.', 'Heater ki awaaz band ho gayi. Pura chalet thanda hai — sirf ek kamre ki deewar abhi bhi garam hai.'],
    ['tree-line', 'Footprints to the Tree Line', 'Fresh footprints leave the chalet, and the gate was locked all night.', 'Subah barf par pairon ke nishaan bahar ki taraf gaye hain. Gate raat bhar band tha, aur chaabi mere paas thi.']
  ],
  'rainy-bus-stop': [
    ['cancelled-bus', 'The Bus That Never Came', 'The board says the 10:30 is cancelled, yet its headlights are already visible.', 'Board par likha hai 10:30 bus cancelled. Bees minute baad usi raaste par headlight dikhi — aur rukne ke liye dheemi hui.'],
    ['second-umbrella', 'The Second Umbrella', 'A second umbrella arrives at a stop where only one person was waiting.', 'Chhata ek hi tha. Ab do hain — aur doosra chhata kisi ne rakha nahi, woh apne aap khada hai.'],
  ],
  'rooftop-party': [
    ['last-dare', 'The Last Dare', 'The final dare names someone who is not at the party tonight.', 'Aakhri dare ka naam padha gaya — aur woh naam yahan kisi ka nahi hai. Sab ek saath phone ki taraf dekhte hain.'],
    ['two-invites', 'Two Invites, One Name', 'Two guests bring the same invitation to the same table.', 'Do logon ne apne-apne invite dikhaye. Dono par same naam, same table — par ek invite kal ki date ka hai.']
  ]
};

function normalizeRows(themeSlug) {
  return (VARIANTS[themeSlug] || []).map(([key, title, premise, opening]) => ({
    key,
    title,
    premise,
    opening,
    is_main: false
  }));
}

/**
 * Every story a title can host: the curated main plot first, then its variants.
 * Custom themes with no variants simply return their single main story.
 */
export function storiesForTheme(theme) {
  if (!theme) return [];
  return [
    {
      key: 'main',
      title: theme.title,
      premise: String(theme.description || '').trim(),
      opening: String(theme.opening_prompt || '').trim(),
      is_main: true
    },
    ...normalizeRows(String(theme.slug || ''))
  ];
}

export function resolveStory(theme, storyKey) {
  const stories = storiesForTheme(theme);
  if (!stories.length) return null;
  const wanted = String(storyKey || 'main').trim();
  return stories.find((story) => story.key === wanted) || stories[0];
}

export function publicStoryOptions(theme) {
  return storiesForTheme(theme).map((story) => ({
    key: story.key,
    title: story.title,
    is_main: Boolean(story.is_main)
  }));
}

// A custom title has one authored story and nothing to rotate to. When the AI
// cannot invent a new episode, one of these hooks is added to the premise so the
// conflict still changes run after run.
const EPISODE_HOOKS = [
  'Is baar ek purani cheez wapas aa gayi hai jo sabne chhupakar rakhi thi.',
  'Aaj raat kisi ne ek naam likhkar chhoda hai — aur woh naam sabne pehchana.',
  'Darwaza khula mila, jabki chaabi kisi ne nahi nikali.',
  'Ek message sabke phone par ek saath aaya, aur sabne padhkar delete kar diya.',
  'Is baar ek adhoori baat ne sabse shaant aadmi ko pehle bolne par majboor kar diya.',
  'Waqt kam hai — ek ghante baad jo hoga, use koi badal nahi sakta.'
];

/** The authored premise for this run, varied by the run number. */
export function freshPremise(premise, runNumber = 1) {
  const base = String(premise || '').trim();
  const hook = EPISODE_HOOKS[Math.abs(Number(runNumber) - 1) % EPISODE_HOOKS.length];
  if (!hook) return base;
  return base ? `${base} ${hook}` : hook;
}

// A run must never open exactly like the run before it. When the AI provider
// cannot write a fresh opening, one of these short beats is added to the
// authored line, rotated by the run number, so consecutive runs still differ.
const OPENING_BEATS = [
  'Bahar ki awaaz achanak band ho jaati hai, jaise kisi ne waqt ko pause kar diya ho.',
  'Ek thandi hawa andar aa kar ruk jaati hai, aur sab kuch pehle se zyada shaant lagne lagta hai.',
  'Kisi ne peeche se dheere se kuch gira diya — par koi mudkar nahi dekhta.',
  'Roshni ek pal ke liye jhilmilaati hai, phir pehle se tez ho jaati hai.',
  'Sabki nazrein ek hi jagah tik jaati hain, aur koi pehla bolne ki himmat nahi karta.',
  'Ek ghadi ki sui ki awaaz pehli baar itni saaf sunai deti hai.',
  'Kisi ke phone par naya message aata hai, aur woh screen ulta rakh deta hai.',
  'Ek purani khushbu hawa mein phail jaati hai — jaise koi bahut pehle yahan tha.'
];

/** The authored opening for this run, varied by the run number. */
export function freshOpeningLine(opening, runNumber = 1) {
  const base = String(opening || '').trim();
  const beat = OPENING_BEATS[Math.abs(Number(runNumber) - 1) % OPENING_BEATS.length];
  return base ? `${base} ${beat}` : beat;
}

export const CHAT_MODES = [
  { slug: 'story', label: 'Normal story chat' },
  { slug: 'intimate', label: 'Intimate / romantic chat' }
];
