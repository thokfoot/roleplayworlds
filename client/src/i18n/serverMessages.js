// The API answers in English, so the interface translates its messages at the
// edge instead of duplicating copy on the server. Exact matches come from the
// generated table; messages that embed a value (room codes, prices, statuses)
// are matched by pattern. Anything unknown falls back to the original text.
import exact from './serverErrors.hi.json';

const PATTERNS = [
  [/^(.+) stepped into the story as (.+)\.$/, '{1} ने {2} के रूप में कहानी में कदम रखा।'],
  [/^Story set: (.+)$/, 'कहानी सेट हुई: {1}'],
  [/^Chat mode: normal story chat\.$/, 'चैट मोड: सामान्य कहानी चैट।'],
  [/^Chat mode: intimate.*$/, 'चैट मोड: इंटिमेट — कास्ट रोमांटिक और शालीन रहती है, कभी स्पष्ट नहीं।'],
  [/^Account is (.+)\. Contact support for appeal\.$/, 'खाता {1} है। अपील के लिए सहायता से संपर्क करें।'],
  [/^Account is (.+)\.$/, 'खाता {1} है।'],
  [/^Account is currently (.+)\. Contact support for appeal\.$/, 'खाता अभी {1} है। अपील के लिए सहायता से संपर्क करें।'],
  [/^All (.+) cast seats for this room are filled\.$/, 'इस रूम की सभी {1} कास्ट सीटें भर चुकी हैं।'],
  [/^Cast seat requires ₹(.+) ticket payment first\.$/, 'कास्ट सीट के लिए पहले ₹{1} का टिकट भुगतान ज़रूरी है।'],
  [/^Forbidden: this Admin Pass does not include the "(.+)" permission\.$/, 'मना: इस एडमिन पास में "{1}" अनुमति शामिल नहीं है।'],
  [/^Notification preference (.+) must be true or false\.$/, 'सूचना प्राथमिकता {1} true या false होनी चाहिए।'],
  [/^Please wait (.+) seconds before requesting another code\.$/, 'दूसरा कोड माँगने से पहले {1} सेकंड रुकें।'],
  [/^Profile image request has already been (.+)\.$/, 'प्रोफ़ाइल इमेज अनुरोध पहले ही {1} हो चुका है।'],
  [/^Report already submitted \((.+)\)\. Duplicate submissions are prevented\.$/, 'रिपोर्ट पहले ही भेजी जा चुकी है ({1})। दोहरी रिपोर्ट नहीं भेजी जा सकती।'],
  [/^Report already submitted \((.+)\)\.$/, 'रिपोर्ट पहले ही भेजी जा चुकी है ({1})।'],
  [/^Target account is (.+)\. Reactivate before issuing bypass login\.$/, 'लक्ष्य खाता {1} है। बायपास लॉगिन जारी करने से पहले इसे फिर सक्रिय करें।'],
  [/^This community is for the (.+) age group\.$/, 'यह कम्युनिटी {1} आयु वर्ग के लिए है।'],
  [/^This is a (.+) role\. Your profile gender is (.+), so you cannot take it\.$/, 'यह {1} भूमिका है। आपकी प्रोफ़ाइल का जेंडर {2} है, इसलिए आप इसे नहीं ले सकते।'],
  [/^Unknown interest: (.+)$/, 'अज्ञात रुचि: {1}'],
  [/^Unknown notification preference: (.+)$/, 'अज्ञात सूचना प्राथमिकता: {1}'],
  [/^You already have a live room \((.+): (.+)\)\. End it before starting a new one\.$/, 'आपके पास पहले से एक लाइव रूम है ({1}: {2})। नया शुरू करने से पहले उसे बंद करें।'],
  [/^You can only create a community for your own age group \((.+)\) or a younger one\.$/, 'आप सिर्फ़ अपने आयु वर्ग ({1}) या उससे छोटे वर्ग की कम्युनिटी बना सकते हैं।']
];

// The mood names the server writes into its "Mood: horror" note.
const MOOD_HI = {
  normal: 'सामान्य',
  horror: 'डरावना',
  romantic: 'रोमांटिक',
  nasty: 'चुलबुला',
  serious: 'गंभीर',
  quarrel: 'झगड़ा',
  religious: 'धार्मिक',
  poetic: 'काव्य'
};

export function localizeServerMessage(message, language = 'en') {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || language !== 'hi') return message;
  const moodMatch = text.match(/^Mood: ([a-z]+)$/);
  if (moodMatch) return `मूड: ${MOOD_HI[moodMatch[1]] || moodMatch[1]}`;
  const hit = exact[text];
  if (hit) return hit;
  for (const [re, template] of PATTERNS) {
    const match = text.match(re);
    if (!match) continue;
    let out = template;
    match.slice(1).forEach((value, i) => { out = out.replaceAll(`{${i + 1}}`, value); });
    return out;
  }
  return message;
}
