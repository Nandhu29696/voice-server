'use strict';
/* Languages a student can listen in. VOICE_LANGUAGES in .env picks from these.
   locale = the regional voice to prefer; espeak = eSpeak NG's name for it. */
module.exports = {
  en: { name: 'English', locale: 'en-IN', espeak: 'en-gb' },
  hi: { name: 'हिन्दी (Hindi)', locale: 'hi-IN', espeak: 'hi' },
  mr: { name: 'मराठी (Marathi)', locale: 'mr-IN', espeak: 'mr' },
  te: { name: 'తెలుగు (Telugu)', locale: 'te-IN', espeak: 'te' },
  ta: { name: 'தமிழ் (Tamil)', locale: 'ta-IN', espeak: 'ta' },
  kn: { name: 'ಕನ್ನಡ (Kannada)', locale: 'kn-IN', espeak: 'kn' },
  ml: { name: 'മലയാളം (Malayalam)', locale: 'ml-IN', espeak: 'ml' },
  gu: { name: 'ગુજરાતી (Gujarati)', locale: 'gu-IN', espeak: 'gu' },
  bn: { name: 'বাংলা (Bengali)', locale: 'bn-IN', espeak: 'bn' },
  pa: { name: 'ਪੰਜਾਬੀ (Punjabi)', locale: 'pa-IN', espeak: 'pa' },
  ur: { name: 'اردو (Urdu)', locale: 'ur-IN', espeak: 'ur' },
  fr: { name: 'Français (French)', locale: 'fr-FR', espeak: 'fr' },
  de: { name: 'Deutsch (German)', locale: 'de-DE', espeak: 'de' },
  es: { name: 'Español (Spanish)', locale: 'es-ES', espeak: 'es' },
};
