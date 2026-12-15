// Curated Roleplay catalogue (single source of truth).
//
// Twenty themes, each with five named characters, a premise, a palette and its
// own artwork slot. `slug` is stable: rooms, links and stored messages resolve
// through it. `subgenre` is a discovery tag only — the two primary genres are
// Discussion and Roleplay and live in taxonomy.js.
//
// Artwork is generated once into client/public/generated/themes/<slug>/ and
// recorded in theme_assets; nothing here triggers generation at page load.

export const ROLEPLAY_THEME_LIMIT = 20;

export const DISCUSSION_THEME_SLUG = 'discussion';

export const SUBGENRES = [
  { slug: 'romance', label: 'Romance' },
  { slug: 'mystery', label: 'Mystery' },
  { slug: 'thriller', label: 'Thriller' },
  { slug: 'drama', label: 'Drama' },
  { slug: 'horror', label: 'Horror' },
  { slug: 'fantasy', label: 'Fantasy' },
  { slug: 'sci-fi', label: 'Science Fiction' },
  { slug: 'historical', label: 'Historical' },
  { slug: 'supernatural', label: 'Supernatural' },
  { slug: 'adventure', label: 'Adventure' },
  { slug: 'crime', label: 'Crime' },
  { slug: 'comedy', label: 'Comedy' },
  { slug: 'sports', label: 'Sports' },
  { slug: 'travel', label: 'Travel' }
];

export const SUBGENRE_SLUGS = SUBGENRES.map((item) => item.slug);

export function isKnownSubgenre(slug) {
  return SUBGENRE_SLUGS.includes(String(slug || '').trim().toLowerCase());
}

// The background sound a new story gets when its creator does not name one.
// Each label holds the words the client sound engine turns into layers.
export const SUBGENRE_AMBIENT = {
  romance: 'Soft Rain & Acoustic Guitar',
  mystery: 'Night Rain & Distant Bells',
  thriller: 'Night Rain & City Hum',
  drama: 'Soft Rain & Slow Music',
  horror: 'Wind & Creaking Doors',
  fantasy: 'Hall Wind & Distant Bells',
  'sci-fi': 'Hull Groans & Distant Alarm',
  historical: 'Shehnai & Oil Lamps',
  supernatural: 'Wind & Distant Bells',
  adventure: 'Ocean Waves & Forest Birds',
  crime: 'City Hum & Night Rain',
  comedy: 'Coffee Machine & Soft Music',
  sports: 'Crowd Murmur & Night Wind',
  travel: 'Rain & Train Tracks'
};

export const DEFAULT_AMBIENT_LABEL = 'Soft Rain & Slow Music';

export function defaultAmbientLabel(subgenre) {
  return SUBGENRE_AMBIENT[String(subgenre || '').trim().toLowerCase()] || DEFAULT_AMBIENT_LABEL;
}

export function characterSlug(name) {
  return String(name || 'character')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'character';
}

function cast(themeSlug, rows) {
  return rows.map(([name, role, description, avatar]) => ({
    name,
    role,
    description,
    // A curated portrait when the theme ships one, else its generated path.
    avatar: avatar || `/generated/themes/${themeSlug}/${characterSlug(name)}.jpg?v=1`
  }));
}

function theme(entry) {
  const { cast: rows, ...rest } = entry;
  return {
    primary_genre: 'roleplay',
    is_listed: 1,
    is_system: 0,
    language_code: 'hi',
    ...rest,
    roles: cast(entry.slug, rows)
  };
}

export const ROLEPLAY_THEMES = [
  theme({
    slug: 'midnight-train',
    title: 'Midnight Train: 2nd AC Coupe',
    category: 'Travel Mystery',
    subgenre: 'mystery',
    sort_order: 10,
    description: 'A rain-delayed overnight train, one sealed envelope, and five passengers who all claim they were asleep.',
    backdrop_gradient: 'linear-gradient(135deg, #1a1033 0%, #3b1d5e 50%, #0f172a 100%)',
    ambient_label: 'Rain & Train Tracks',
    opening_prompt: 'Raat ke 11:45 baj rahe hain. Bahar tez baarish hai aur coupe ki light achanak flicker karti hai. Seat 4 ke neeche ek sealed lifafa mila hai...',
    polls: [
      { question: 'Lifafa abhi kholna chahiye ya TTE ka wait karein?', options: ['Abhi kholo!', 'TTE ko dikhao', 'Chhupa kar rakho'] },
      { question: 'Agla station aane par kaun utarne ki koshish karega?', options: ['Naina Qureshi', 'Kabir Sethi', 'Koi nahi'] }
    ],
    cast: [
      ['Aarav Menon', 'Co-Passenger', 'Returns to the city after a funeral and keeps his ticket stub like a talisman.'],
      ['Ramesh Yadav', 'TTE Officer', 'Twenty-two years on this route; knows exactly who boarded at which station.'],
      ['Bhola', 'Chaiwala', 'Hears every corridor conversation and sells gossip with the tea.'],
      ['Naina Qureshi', 'Mystery Stranger', 'Books this coupe every monsoon and never gives a straight answer.'],
      ['Kabir Sethi', 'Runaway Groom', 'Wedding in six hours, no phone, no explanation.'],
      ['Devika Raut', 'Sleeper-Berth Neighbour', 'Wakes only when the train stops, and remembers the station that is not on the timetable.']
    ]
  }),
  theme({
    slug: 'late-night-cab',
    title: 'Late-Night Cab: Highway Shortcut',
    category: 'Urban Thriller',
    subgenre: 'thriller',
    sort_order: 20,
    description: 'GPS dies outside the city, the driver takes a shortcut, and nobody in the car agrees on where they were going.',
    backdrop_gradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 45%, #4c1d95 100%)',
    ambient_label: 'Night Rain & Lo-fi Radio',
    opening_prompt: 'GPS signal gayab ho gaya hai. Driver ne shortcut liya hai aur car mein purana romantic gaana baj raha hai...',
    polls: [
      { question: 'Car dhaba par rokein ya seedha chalti rahe?', options: ['Chai Dhaba stop!', 'Chalti rahe'] },
      { question: 'Sabse pehle sach kaun bolega?', options: ['Aditya Rao', 'Rhea Kapoor', 'Salim Bhai'] }
    ],
    cast: [
      ['Rhea Kapoor', 'Front Seat Co-Rider', 'Missed her flight and trusted the first car that stopped.'],
      ['Salim Bhai', 'Driver', 'Thirty years of night shifts; remembers every passenger who never paid.'],
      ['Aditya Rao', 'Ex-Flame', 'Got in at the last second and has not stopped staring.'],
      ['Meenakshi Iyer', 'Corporate Boss', 'On a call that never ends, hiding a folder in her bag.'],
      ['Faisal Khan', 'Backseat Journalist', 'Recording everything and claiming it is for a story.'],
      ['Aditi Sharma', 'Late-Shift Nurse', 'Going home after eighteen hours and holding the only charged phone.']
    ]
  }),
  theme({
    slug: 'office-overtime',
    title: 'After Hours: The 14th Floor',
    category: 'Workplace Drama',
    subgenre: 'drama',
    sort_order: 30,
    description: 'The lift locks at 11 PM between a corporate floor and a hotel suite level, and the night receptionist holds the only key card.',
    backdrop_gradient: 'linear-gradient(135deg, #1f122b 0%, #581c45 50%, #111827 100%)',
    ambient_label: 'City Skyline & Quiet AC',
    opening_prompt: 'Lift lock ho chuki hai. Floor 14 par sirf coffee machine, ek missing presentation file aur hotel ka night receptionist bacha hai...',
    polls: [
      { question: 'Coffee break mein truth-or-dare khelein?', options: ['Haan, bilkul!', 'Sirf kaam par focus'] },
      { question: 'File kisne chhupayi?', options: ['Vikram Sethi', 'Dev Saxena', 'Grace Mathew'] }
    ],
    cast: [
      ['Vikram Sethi', 'Rival Lead', 'Stayed late to bury a rival proposal, not to help.'],
      ['Ananya Bose', 'New Intern', 'Has the file everyone wants and no idea why.'],
      ['Grace Mathew', 'Night Receptionist', 'Knows which rooms were booked under fake names.'],
      ['Dev Saxena', 'Tech Genius', 'Can open the lift, cannot explain the deleted emails.'],
      ['Harpal Singh', 'Night Security', 'Nineteen years of night logs, one page missing.'],
      ['Ritu Malhotra', 'Cleaning Supervisor', 'Has keys to every floor and knows who really works after midnight.']
    ]
  }),
  theme({
    slug: 'wedding-guest',
    title: 'Big Fat Wedding: Terrace Afterparty',
    category: 'Family Drama',
    subgenre: 'drama',
    sort_order: 40,
    description: 'The baraat is downstairs, the afterparty is on the terrace, and the uninvited ex arrived with a photograph.',
    backdrop_gradient: 'linear-gradient(135deg, #3b0764 0%, #831843 55%, #451a03 100%)',
    ambient_label: 'Distant Dhol & Fairy Lights',
    opening_prompt: 'Neeche DJ chal raha hai, par terrace par achanak Uninvited Ex entry maarta hai aur haath mein ek purani photo hai...',
    polls: [
      { question: 'Ex ko neeche bhejein ya baat sunein?', options: ['Baat suno!', 'Bahar nikalo'] },
      { question: 'Terrace par sabse zyada drama kaun karega?', options: ['Raghav Malhotra', 'Nikhil Rastogi', 'Aryan Mehta'] }
    ],
    cast: [
      ['Raghav Malhotra', "Groom's Brother", 'Best man, worst secret-keeper.'],
      ['Simran Ahuja', "Bride's Best Friend", 'Runs the games and the group chat.'],
      ['Nikhil Rastogi', 'Uninvited Ex', 'Brought a photo and no invitation.'],
      ['Tanya Bhatt', 'Wedding Planner', 'Has a clipboard and one crisis per page.'],
      ['Aryan Mehta', 'NRI Cousin', 'Flew in from Toronto, knows nothing, asks everything.'],
      ['Pandit Joshi', 'Family Priest', 'Has the muhurat timing and an unpaid bill.']
    ]
  }),
  theme({
    slug: 'monsoon-cafe',
    title: 'Monsoon Café: Last Table',
    category: 'Slow-burn Romance',
    subgenre: 'romance',
    sort_order: 50,
    description: 'Rain seals five strangers into a café, and the barista starts a game nobody can leave.',
    backdrop_gradient: 'linear-gradient(135deg, #064e3b 0%, #1e293b 55%, #312e81 100%)',
    ambient_label: 'Coffee Machine & Heavy Rain',
    opening_prompt: 'Bahar baarish itni tez hai ki koi ghar nahi ja sakta. Barista ne sabke liye free hot chocolate rakhi hai aur ek game shuru kiya hai...',
    polls: [
      { question: 'Table par kaun apna diary page padhega?', options: ['Arjun Kaul', 'Priya Nair', 'Sameer Ali'] },
      { question: 'Next song request?', options: ['Soft Acoustic', '90s Bollywood', 'Jazz'] }
    ],
    cast: [
      ['Ishaan Dutta', 'Barista Poet', "Writes on order slips and remembers every regular's usual."],
      ['Leela Menon', 'Solo Traveller', 'Missed her connection and lost her luggage on purpose.'],
      ['Arjun Kaul', 'Heartbroken Artist', 'Sketching everyone and hiding the one sketch that matters.'],
      ['Priya Nair', 'Blind Date', 'Waiting for someone who is not coming.'],
      ['Sameer Ali', 'Old Flame', 'Came in for shelter, stayed for the person he left.'],
      ['Rekha Salvi', 'Café Owner', 'Closing the shop for good next week and telling nobody.']
    ]
  }),
  theme({
    slug: 'haunted-haveli',
    title: 'Haunted Haveli: Room 13',
    category: 'Horror',
    subgenre: 'horror',
    sort_order: 60,
    description: 'A restored haveli with thirteen rooms, and a courtyard that keeps the lamps lit for guests who never checked out.',
    backdrop_gradient: 'linear-gradient(135deg, #18181b 0%, #450a0a 60%, #09090b 100%)',
    ambient_label: 'Wind & Creaking Doors',
    opening_prompt: 'Kaka ne Room 13 ke saamne jaana mana kiya hai. Aadhi raat ko us kamre ka darwaza khula hai aur gramophone baj raha hai...',
    polls: [
      { question: 'Room 13 ka darwaza kaun kholay?', options: ['Vivaan Bhatia', 'Dr. Rukmini Shah', 'Sister Anjali'] },
      { question: 'Gramophone band karein ya sunte rahein?', options: ['Band karo', 'Sunte raho'] }
    ],
    cast: [
      ['Mohan Kaka', 'Caretaker', 'Third generation to keep the same room locked.'],
      ['Dr. Rukmini Shah', 'Folk Historian', 'Came to document, staying because she heard her own name.'],
      ['Vivaan Bhatia', 'Guest', 'Booked Room 13 by accident, or so he says.'],
      ['Sister Anjali', "Priest's Apprentice", 'Carries salt, camphor, and doubts.'],
      ['Farah Sheikh', 'Documentary Filmmaker', 'Footage she cannot explain is still recording.'],
      ['Baba Keshav', 'Night Priest', 'Walks the courtyard with a lamp and never crosses the thirteenth door.']
    ]
  }),
  theme({
    slug: 'airport-encounter',
    title: 'Terminal: Last Departure',
    category: 'Travel Romance',
    subgenre: 'romance',
    sort_order: 70,
    description: 'Every flight is cancelled, every bus is full, and the terminal stays open until morning.',
    backdrop_gradient: 'linear-gradient(135deg, #0c4a6e 0%, #1e293b 55%, #0f172a 100%)',
    ambient_label: 'Boarding Announcements & Rain',
    opening_prompt: 'Saari flights cancel hain aur last bus bhi chhoot chuki hai. Terminal subah tak khula hai, aur do ajnabi ek charging point share kar rahe hain...',
    polls: [
      { question: 'Last seat kise mile?', options: ['Tara Iyer', 'Bela Roy', 'Karan Gill'] },
      { question: 'Subah tak kaun saath baithayega?', options: ['Tara + Karan', 'Bela + Yusuf'] }
    ],
    cast: [
      ['Tara Iyer', 'Stranded Passenger', 'Rebooking a life she is not sure she wants.'],
      ['Yusuf Merchant', 'Night Desk Agent', 'Has one seat left and a rule about favouritism.'],
      ['Bela Roy', 'Bus Commuter', 'Missed the last bus and refuses to call home.'],
      ['Karan Gill', 'Off-Duty Pilot', 'Grounded, unrecognised, relieved.'],
      ['Mrs. Fernandes', 'Tea Stall Owner', 'Has seen a thousand farewells and remembers the good ones.'],
      ['Nikhil Bhatt', 'Rebooking Clerk', 'Holds the last seat and a rule against favours.']
    ]
  }),
  theme({
    slug: 'college-reunion',
    title: 'College Reunion: Five Years Later',
    category: 'Drama',
    subgenre: 'drama',
    sort_order: 80,
    description: 'Batch of 2021, one hostel lawn, and a group photo everyone remembers differently.',
    backdrop_gradient: 'linear-gradient(135deg, #172554 0%, #4338ca 50%, #1e1b4b 100%)',
    ambient_label: 'Acoustic Guitar & Night Lawn',
    opening_prompt: 'Reunion toast ke saath shuru hua aur group photo haath se haath ghoom rahi hai. Us photo mein ek insaan hai jo kabhi graduate nahi hua...',
    polls: [
      { question: 'Photo dobara print karayein ya jala dein?', options: ['Print karao', 'Jala do'] },
      { question: 'Purani warden report kaun kholey?', options: ['Nandini Rao', 'Prof. Das', 'Arnav Deshpande'] }
    ],
    cast: [
      ['Nandini Rao', 'Organiser', 'Made the group chat and the seating plan.'],
      ['Arnav Deshpande', 'Topper', 'Arrived late, left early, came back.'],
      ['Shreya Pillai', 'Dropout', 'Invited by mistake, staying on purpose.'],
      ['Rohan Bhatt', 'Gym Friend', 'Still calls everyone by their hostel nicknames.'],
      ['Prof. Das', 'Former Warden', 'Knows which rooms were raided and which records were changed.'],
      ['Sunita Maushi', 'Canteen Owner', 'Fed the batch for four years and remembers who paid.']
    ]
  }),
  theme({
    slug: 'cozy-homestay',
    title: 'Hill Retreat: Power Cut',
    category: 'Mystery Romance',
    subgenre: 'mystery',
    sort_order: 90,
    description: 'A coffee-estate homestay, a storm, no power, and a guest who arrived with the wrong name.',
    backdrop_gradient: 'linear-gradient(135deg, #14532d 0%, #1e293b 55%, #09090b 100%)',
    ambient_label: 'Forest Crickets & Rain',
    opening_prompt: 'Raat 9 baje generator band ho gaya. Guest register mein ghar ki capacity se ek zyada naam hai...',
    polls: [
      { question: 'Register kaun check karega?', options: ['Esther Thomas', 'Bipin Chettri', 'Zoya Ansari'] },
      { question: 'Bijli aane se pehle kaun bahar jayega?', options: ['Neel Kapadia', 'Meghna Rai', 'Koi nahi'] }
    ],
    cast: [
      ['Esther Thomas', 'Homestay Owner', 'Runs the estate alone since her brother left.'],
      ['Neel Kapadia', 'Guest', "Booked under his brother's name."],
      ['Meghna Rai', 'Botanist', 'Studying the estate, avoiding why.'],
      ['Bipin Chettri', 'Caretaker', 'Walks the property line every night with a torch.'],
      ['Zoya Ansari', 'Travel Writer', 'Here for a review, staying for the story.'],
      ['Prakash Chettri', 'Hill Taxi Driver', 'Drives the last road in any weather and knows who came up.']
    ]
  }),
  theme({
    slug: 'film-set-backstage',
    title: 'Film Set Vanity: Cut & Chemistry',
    category: 'Entertainment Drama',
    subgenre: 'drama',
    sort_order: 100,
    description: 'A rain-hit shoot, two leads who cannot stand each other, and a director who needs one honest take.',
    backdrop_gradient: 'linear-gradient(135deg, #422006 0%, #7c2d12 50%, #1c1917 100%)',
    ambient_label: 'Studio Buzz & Rain on Canvas',
    opening_prompt: 'Vanity van hi ekmatra sookhi jagah hai. Subah 6 baje chemistry test hai aur script floor par hi rewrite ho rahi hai...',
    polls: [
      { question: 'Chemistry test ke liye kaunsa scene?', options: ['Confession', 'Fight', 'Silence'] },
      { question: 'Kaun set chhod kar jayega?', options: ['Ayesha Kapoor', 'Rudra Nair', 'Bunny Sethi'] }
    ],
    cast: [
      ['Ayesha Kapoor', 'Lead Actress', 'Three flops, one last contract.'],
      ['Rudra Nair', 'Lead Actor', 'Punctual, prepared, unbearable.'],
      ['Bunny Sethi', 'Director', 'Has shot the same scene eleven times.'],
      ['Manoj Da', 'Makeup Artist', 'Hears every confession under the lights.'],
      ["Kiara D'Souza", 'Script Supervisor', 'The only person who read draft seven.'],
      ['Chotu', 'Spot Boy', 'Holds the umbrella and hears every fight under it.']
    ]
  }),
  theme({
    slug: 'bookstore-crush',
    title: 'Old Bookstore: Secret Notes',
    category: 'Romance',
    subgenre: 'romance',
    sort_order: 110,
    description: 'A second-hand bookshop, a handwritten note in the margins, and a reply left in the same book.',
    backdrop_gradient: 'linear-gradient(135deg, #27272a 0%, #78350f 55%, #18181b 100%)',
    ambient_label: 'Page Turns & Rain',
    opening_prompt: 'Dukaan agle hafte band ho rahi hai. Usi kitaab ke margins mein pichhle do saal se notes aa-ja rahe hain...',
    polls: [
      { question: 'Aakhri note kis kitaab mein chhodein?', options: ['Draft 7', 'Purani diary', 'Cash register'] },
      { question: 'Dukaan kaun khareedega?', options: ['Dhruv Pandit', 'Anupama Sen', 'Koi nahi'] }
    ],
    cast: [
      ['Anupama Sen', 'Bookshop Owner', 'Selling because the lease ended, not because she wants to.'],
      ['Ishaan Vora', 'Regular', 'Buys books he never reads to leave notes.'],
      ['Ritu Chawla', 'Restorer', 'Finds things inside old pages, including money and apologies.'],
      ['Dhruv Pandit', "Landlord's Son", "Measuring the shop for someone else's future."],
      ['Miss Lobo', 'Neighbour', 'Has watched everyone walk in and out for thirty years.'],
      ['Salim Khan', 'Book Delivery Man', 'Drops parcels at the back door and reads the first page of each.']
    ]
  }),
  theme({
    slug: 'cruise-deck',
    title: 'Goa Cruise: Midnight Deck',
    category: 'Travel Mystery',
    subgenre: 'mystery',
    sort_order: 120,
    description: 'Three days at sea, a passenger manifest that does not match the guest list, and a deck that empties at midnight.',
    backdrop_gradient: 'linear-gradient(135deg, #082f49 0%, #1d4ed8 50%, #1e1b4b 100%)',
    ambient_label: 'Ocean Waves & Deck Music',
    opening_prompt: 'Kisi ne dhakka diya, koi gir gaya, aur ship agle chalis ghante tak port par nahi rukegi...',
    polls: [
      { question: 'Manifest kaun check karega?', options: ['Captain Fernandes', 'Sana Merchant', 'Ranjit Kale'] },
      { question: 'Deck par aakhri baar kaun dikha?', options: ['Ira Bhatnagar', "Joel D'Souza", 'koi nahi'] }
    ],
    cast: [
      ['Captain Fernandes', 'Master of the Vessel', 'Must keep order without a police force.'],
      ['Sana Merchant', 'Cruise Director', 'Knows every request and every complaint.'],
      ["Joel D'Souza", 'Bartender', "Poured the missing passenger's last drink."],
      ['Ira Bhatnagar', 'Passenger', 'Honeymooning alone.'],
      ['Ranjit Kale', 'Security Officer', 'Found the coat, lost the footage.'],
      ['Dr. Nair', 'Ship Doctor', 'Signed the missing passenger fit to travel hours before the fall.']
    ]
  }),
  theme({
    slug: 'emberfall',
    title: 'Emberfall: The Ashen Court',
    category: 'Fantasy',
    subgenre: 'fantasy',
    sort_order: 130,
    description: 'A kingdom without an heir, a regent with a crown that does not fit, and a court where every favour has a price.',
    backdrop_gradient: 'linear-gradient(135deg, #1c1917 0%, #7c2d12 55%, #0c0a09 100%)',
    ambient_label: 'Hall Draughts & Distant Bells',
    opening_prompt: 'Purane raja ki seal gayab hai. Jo bhi subah hone se pehle use dhoond le, agla shasak wahi hoga...',
    polls: [
      { question: 'Seal kis kamre mein hai?', options: ['Ashen hall', 'Tower archive', 'Crypt'] },
      { question: 'Kaun sabse pehle jhooth bolega?', options: ['Lady Mirelle', 'Prince Aldric', 'Magister Orin'] }
    ],
    cast: [
      ['Lady Mirelle Vane', 'Spymaster', "Keeps a ledger of everyone's debts, including her own."],
      ['Prince Aldric', 'Reluctant Heir', 'Third in line, first to be blamed.'],
      ['Magister Orin', 'Court Mage', 'Reads the ash and lies about what it says.'],
      ['Sera of the Hollow', 'Rebel Envoy', 'Came to negotiate, stayed to watch the court eat itself.'],
      ['Healer Wen', 'Royal Physician', 'Signed two death certificates that were premature.'],
      ['Ser Rodrik', 'Captain of the Guard', 'Obeys the crown, not the person wearing it.']
    ]
  }),
  theme({
    slug: 'station-vega',
    title: 'Station Vega: Orbit Decay',
    category: 'Science Fiction',
    subgenre: 'sci-fi',
    sort_order: 140,
    description: 'A mining station losing altitude, a crew of five, and a distress signal that came from inside the hull.',
    backdrop_gradient: 'linear-gradient(135deg, #082f49 0%, #0e7490 55%, #020617 100%)',
    ambient_label: 'Hull Groans & Alarm Pulses',
    opening_prompt: 'Fuel sirf nabbe minute ka bacha hai, escape pod ek hai, aur distress signal us bhasha mein countdown kar raha hai jo kisi ne program nahi ki...',
    polls: [
      { question: 'Escape pod kis ke liye?', options: ['Samples', 'Crew', 'Dono nahi'] },
      { question: 'Signal ka source?', options: ['Hull breach', 'NIX', 'Koi aur'] }
    ],
    cast: [
      ['Ila Rao', 'Station Chief', 'Will not leave without the samples.'],
      ['Tomas Rybak', 'Engineer', 'Can fix the reactor or the comms, not both.'],
      ['NIX', 'Systems Technician', 'Talks to the station more than to people.'],
      ['Jae-min Park', 'Medic', 'Trained for injuries, not for this.'],
      ['Captain Voss', 'Visiting Auditor', 'Inspecting the station that is falling.'],
      ['Ashwin Dey', 'Shuttle Pilot', 'One seat booked, orders to stay docked.']
    ]
  }),
  theme({
    slug: 'darbar-of-amber',
    title: 'Darbar of Amber: The Stolen Seal',
    category: 'Historical',
    subgenre: 'historical',
    sort_order: 150,
    description: 'A royal court in the last year of its independence, a missing seal, and five people whose loyalty is priced differently.',
    backdrop_gradient: 'linear-gradient(135deg, #451a03 0%, #a16207 55%, #1e1b4b 100%)',
    ambient_label: 'Shehnai & Oil Lamps',
    opening_prompt: 'Sandhi par subah hone wale hain. Mohar ke bina woh sandhi sirf kaghaz hai...',
    polls: [
      { question: 'Sandhi par kaun pehle haan bolega?', options: ['Rajkumari Meera', 'Senapati Vikram', 'Pandit Shastri'] },
      { question: 'Asli mohar kahan hai?', options: ['Darbar', 'Mandir', 'Videshi dubara'] }
    ],
    cast: [
      ['Rajkumari Meera', 'Heir Apparent', 'Educated abroad, distrusted at home.'],
      ['Vikram Singh', 'Senapati', "Controls the gates and the guard's loyalty."],
      ['Pandit Shastri', 'Court Scholar', 'Wrote the treaty and knows which clause is a trap.'],
      ['Gulbadan', 'Court Singer', 'Hears what ministers say when they think music covers it.'],
      ['Edward Hale', 'Foreign Envoy', 'Polite, patient, holding a second draft.'],
      ['Bano', 'Maid of the Zenana', 'Carries messages between wings and remembers all of them.']
    ]
  }),
  theme({
    slug: 'whispering-peepal',
    title: 'Whispering Peepal',
    category: 'Supernatural',
    subgenre: 'supernatural',
    sort_order: 160,
    description: 'A village where the peepal tree at the crossroads repeats what it hears after dark.',
    backdrop_gradient: 'linear-gradient(135deg, #14532d 0%, #1e1b4b 55%, #020617 100%)',
    ambient_label: 'Crickets & Leaf Rustle',
    opening_prompt: 'Kal raat teen logon ne ped se apni hi awaaz suni. Unmein se ek saal pehle mar chuka tha...',
    polls: [
      { question: 'Ped ke paas raat mein kaun jayega?', options: ['Naina', 'Imran', 'Pandit Tiwari'] },
      { question: 'Sarpanch kya faisla legi?', options: ['Ped kaato', 'Pooja karao', 'Chup raho'] }
    ],
    cast: [
      ['Sarpanch Devi', 'Sarpanch Devi', 'Decides what the village is allowed to remember.'],
      ['Masterji Raghunath', 'Schoolteacher', 'Records folk stories and doubts them publicly.'],
      ['Naina', 'Returning Daughter', 'Left at eighteen, back for the funeral.'],
      ['Pandit Tiwari', 'Temple Priest', 'The only one who will not go near the tree.'],
      ['Imran', 'Local Reporter', 'Here for a viral story, staying because of the second voice.'],
      ['Champa', 'Village Midwife', 'Delivered half the village and buries its secrets.']
    ]
  }),
  theme({
    slug: 'lost-temple',
    title: 'Lost Temple Expedition',
    category: 'Adventure',
    subgenre: 'adventure',
    sort_order: 170,
    description: 'A flooded valley, a temple that appears for six weeks a year, and a map that three people paid for.',
    backdrop_gradient: 'linear-gradient(135deg, #0f766e 0%, #a16207 55%, #0c0a09 100%)',
    ambient_label: 'River Current & Birds',
    opening_prompt: 'Paani chalis ghante mein badh jayega, aur map mein ek galti jaan-boojh kar chhodi gayi hai...',
    polls: [
      { question: 'Map ki galti kis disha mein hai?', options: ['North gate', 'River bend', 'Cave'] },
      { question: 'Artefact kaun nikalega?', options: ['Dr. Kavya', 'Sameer Qureshi', 'Mr. Batra'] }
    ],
    cast: [
      ['Kavya Menon', 'Archaeologist', 'Has a permit and a theory.'],
      ['Bikram Thapa', 'Local Guide', 'Knows the valley better than the map does.'],
      ['Elise Moreau', 'Photographer', 'Commissioned by someone who did not come.'],
      ['Sameer Qureshi', 'Rival Explorer', 'Arrived first, lost two porters.'],
      ['Mr. Batra', 'Funder', 'Wants one artefact, not the truth.'],
      ['Karma Sherpa', 'Porter', 'Carries the bags and the map nobody trusts.']
    ]
  }),
  theme({
    slug: 'vault-12',
    title: 'Vault 12: The Inside Job',
    category: 'Crime Thriller',
    subgenre: 'crime',
    sort_order: 180,
    description: 'Six hours, one vault, five people who each think they are the only one who can betray the plan.',
    backdrop_gradient: 'linear-gradient(135deg, #0c0a09 0%, #7c2d12 55%, #111827 100%)',
    ambient_label: 'Rain on Asphalt & Work Lamp',
    opening_prompt: 'Alarm pehle se disarm hai — matlab crew mein se kisi ne ghanton pehle hi ye kaam kar diya...',
    polls: [
      { question: 'Vault kaun kholega?', options: ['Mira', 'Fuse', 'Zero'] },
      { question: 'Deal kaun todega?', options: ['Bunty', 'Adv. Sengupta', 'Fuse'] }
    ],
    cast: [
      ['Zero', 'Mastermind', 'Planned six jobs, finished five.'],
      ['Anil Kumar', 'Inside Man', 'Bank employee with a clean record and a second phone.'],
      ['Mira', 'Safecracker', 'Retired until last Tuesday.'],
      ['Bunty', 'Getaway Driver', 'Has the van, not the nerve.'],
      ['Adv. Sengupta', 'Negotiator', 'On the phone, already cutting a deal.'],
      ['Constable Rathi', 'Beat Constable', 'Walks past the bank every hour and noticed the lights.']
    ]
  }),
  theme({
    slug: 'hostel-207',
    title: 'Hostel 207: Exam Week',
    category: 'Comedy',
    subgenre: 'comedy',
    sort_order: 190,
    description: 'Four juniors, one senior, a broken geyser, and an exam in nine hours.',
    backdrop_gradient: 'linear-gradient(135deg, #14532d 0%, #365314 55%, #1c1917 100%)',
    ambient_label: 'Tube Light Hum & Mess Clatter',
    opening_prompt: 'Question paper leak ho gaya, warden round par hai, aur kisi ko nahi pata photocopy kaun laya...',
    polls: [
      { question: 'Photocopy kahan chhupayein?', options: ['Geyser', 'Mess', 'Kaka ki chair'] },
      { question: 'Warden ko kaun face karega?', options: ['Megha', 'Chotu', 'Topper'] }
    ],
    cast: [
      ['Rohan Yadav', 'Junior', 'Has notes for every subject except his own.'],
      ['Megha Pillai', 'Hostel Prefect', 'Enforces rules she helped break last year.'],
      ['Bittu', 'Mess Worker', 'Trades extra parathas for information.'],
      ['Aarav Iyer', 'Rank Holder', 'Slept through the leak and knows nothing.'],
      ['Kaka', 'Night Watchman', 'Has seen everything and files nothing.'],
      ['Dr. Shukla', 'Warden', 'Does rounds at midnight and checks the geyser first.']
    ]
  }),
  theme({
    slug: 'last-raid',
    title: 'The Last Raid: Kabaddi Final',
    category: 'Sports Drama',
    subgenre: 'sports',
    sort_order: 200,
    description: 'A district final, a captain with a bad ankle, and a rival team that knows the playbook.',
    backdrop_gradient: 'linear-gradient(135deg, #7f1d1d 0%, #b45309 55%, #0c0a09 100%)',
    ambient_label: 'Floodlights & Crowd Murmur',
    opening_prompt: 'Pandrah minute bache hain, ek point peeche, aur coach ki half-time talk kaam nahi aayi...',
    polls: [
      { question: 'Aakhri raid kaun karega?', options: ['Sana Kaur', 'Jassi', 'Gopi'] },
      { question: 'Coach ka faisla?', options: ['Sana ko khelao', 'Jassi ko bhejo', 'Timeout'] }
    ],
    cast: [
      ['Sana Kaur', 'Raider', 'Playing hurt and hiding it badly.'],
      ['Ramesh Pawar', 'Coach', 'Has not won a final in eleven years.'],
      ['Gopi', 'Defender', 'The only one who can stop their star raider.'],
      ['Jassi', 'Substitute', 'Warmed up for six matches, never sent on.'],
      ['Neha', 'Local Journalist', 'Asked one question nobody wanted answered.'],
      ['Pinky', 'Team Physio', "Tapes the captain's ankle and tells nobody."]
    ]
  })
];

// The hidden system theme every Discussion room points at. It is never listed,
// never counted against the Roleplay cap, and carries no casting or artwork:
// Discussion uses the neutral surface defined in the client.
export const DISCUSSION_THEME = {
  slug: DISCUSSION_THEME_SLUG,
  title: 'Discussion',
  category: 'Discussion',
  subgenre: '',
  primary_genre: 'discussion',
  description: 'Master-led discussion room with a custom topic.',
  backdrop_gradient: 'linear-gradient(135deg, #111318 0%, #1f2430 55%, #0b0d12 100%)',
  ambient_label: '',
  opening_prompt: '',
  polls: [],
  roles: [],
  language_code: null,
  is_listed: 0,
  is_system: 1,
  sort_order: 0
};

export function themeBySlug(slug) {
  return ROLEPLAY_THEMES.find((item) => item.slug === slug) || null;
}

export function themeAssetPlan(entry) {
  const base = `/generated/themes/${entry.slug}`;
  return [
    { kind: 'thumbnail', url: `${base}/thumbnail.jpg`, asset_key: '' },
    { kind: 'background', url: `${base}/background.jpg`, asset_key: '' },
    ...entry.roles.map((role) => ({
      kind: 'portrait',
      asset_key: role.name,
      url: role.avatar.split('?')[0]
    }))
  ];
}
