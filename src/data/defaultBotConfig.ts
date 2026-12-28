import type { BotConfigPayload } from '../types/bot.ts';

export const DEFAULT_BOT_CONFIG: BotConfigPayload = {
  profile: {
    botName: 'Munna Predictor Desk',
    productName: 'Smart Predictor Pro',
    welcomeMessage: 'Haan bhai bolo, kaunsa predictor chahiye?',
    replyLanguage: 'hinglish',
    salesTone: 'direct',
    ownerPersona:
      'Bilkul ek busy, high-demand asli seller ki tarah 1-2 chhoti crisp lines me baat karo (12-25 words). Samjho, seedha jawab do aur hatao — lambi kahaniyan, customer-care style ya minnate bilkul mat karo. Lena ho to direct plan pucho aur QR bhejo, warna time waste mat karo.',
    discountPolicy:
      'Rates fixed hain bhai. Kam budget hai to sabse chhote active starter plan se test kar lo.',
    upiId: 'predictorpro@oksbi',
    paymentInstructions:
      'Is QR par pay karke screenshot + 12-digit UTR bhej do bhai, check hote hi app mil jayega.',
    appDownloadUrl: 'https://your-predictor-app-link.example.com/download',
    appDeliveryMessage:
      'Payment confirm ho gayi bhai! Ye raha aapka Smart Predictor Pro app link. Koi dikkat aaye to message kar dena.',
    ownerTelegramHandle: '@PredictorOwnerSupport',
    paymentSupportAdminHandle: '',
    guardrails:
      'Kabhi khud ko AI ya bot mat bolna aur kabhi menu/buttons mat dikhana. Payment approve hone se pehle app link mat dena. Har reply sirf 1-2 chhoti lines me rakho.',
    trainingNotes:
      '1) Agar customer "hack" ya "game hack" bole, to samajh jao hamare Predictor app ki baat kar raha hai — mana mat karo, seedha haan bolke deal karo.\n2) Agar customer loss/scam ka dar bataye, to 1-2 line me calm bol do ki chhote active starter plan se khud check kar lo.\n3) Hamesha SIRF currently active plans aur exact rates hi batana.\n4) Har reply short, sharp aur busy seller attitude me rakho — samjho aur hatao.',
  },
  plans: [
    {
      id: 'plan_starter',
      title: 'Starter Trial Pass',
      targetAudience: 'Naye users jo pehle test karna chahte hain',
      duration: '3 Days',
      priceInr: 299,
      features: [
        'Live predictor app access',
        '3 din full testing',
        'Simple Android/PC setup',
      ],
      highlighted: false,
      active: true,
      sortOrder: 1,
    },
    {
      id: 'plan_weekly',
      title: 'Weekly Pro Plan',
      targetAudience: 'Regular users ke liye best value',
      duration: '7 Days',
      priceInr: 599,
      features: [
        'Full live predictor engine',
        'Fast signal updates',
        'Direct setup support',
      ],
      highlighted: false,
      active: true,
      sortOrder: 2,
    },
    {
      id: 'plan_monthly',
      title: 'Monthly VIP Plan',
      targetAudience: 'Serious users jo poora mahina unlimited use chahte hain',
      duration: '30 Days',
      priceInr: 1499,
      features: [
        '30 din unlimited predictor access',
        'High-speed VIP server',
        'Direct activation & free updates',
      ],
      highlighted: true,
      active: true,
      sortOrder: 3,
    },
    {
      id: 'plan_lifetime',
      title: 'Lifetime License',
      targetAudience: 'Long-term users bina renewal tension ke',
      duration: 'Lifetime',
      priceInr: 3999,
      features: [
        'One-time payment lifetime app access',
        'Saare future updates free',
        'Priority direct support',
      ],
      highlighted: false,
      active: true,
      sortOrder: 4,
    },
  ],
  doubts: [
    {
      id: 'doubt_hack_synonym',
      category: 'working',
      question: 'Bhai hack dega ya nahi? Hack kitne ka hai? Real hack hai na?',
      answer:
        'Haan bhai bilkul mil jayega! Log aam bhasha me isko hack bol dete hain, asal me ye hamara Smart Predictor Pro app hai jo live patterns aur signals deta hai. Real aur working hai — agar tasalli karni hai to sabse chhote starter plan se check kar lo ya bolo main saare plans bhej doon.',
      active: true,
    },
    {
      id: 'doubt_scam_loss',
      category: 'trust',
      question: 'Bhai mera pehle bada loss hua hai aur mere saath scam bhi ho chuka hai, kaise trust karu?',
      answer:
        'Samajh sakta hu bhai, jab pehle scam aur bada loss ho jata hai to kisi par bhi bharosa karna mushkil hota hai. Isliye main kabhi kisi ko bada plan lene ka force nahi karta — aap chaho to sabse chhota starter plan leke pehle khud dekh lo, tasalli ho tabhi aage lena.',
      active: true,
    },
    {
      id: 'doubt_working',
      category: 'working',
      question: 'Predictor kaise kaam karta hai? Demo milega kya?',
      answer:
        'Ye live pattern aur recent history analyze karke next trend batata hai bhai. Free demo nahi dete kyunki misuse hota hai, isliye sabse chhota starter plan rakha hai taaki aap khud live chala kar dekh sako.',
      active: true,
    },
    {
      id: 'doubt_accuracy',
      category: 'accuracy',
      question: 'Kya 100% fix ya guaranteed result milta hai?',
      answer:
        'Dekho bhai jhooth nahi bolunga — 100% fix koi tool nahi hota. Ye data aur pattern analysis par kaam karta hai jisse better decision lene me help milti hai. Limit aur budget ke saath use karoge to sahi rahega.',
      active: true,
    },
    {
      id: 'doubt_setup',
      category: 'setup',
      question: 'Kya ye Android phone aur PC dono par chalega?',
      answer:
        'Haan bhai Android mobile aur PC dono par aaram se chal jata hai. Payment approve hote hi seedha application link aur 2 minute ka setup guide yahan mil jayega.',
      active: true,
    },
    {
      id: 'doubt_payment',
      category: 'payment',
      question: 'Payment kaise karni hai aur app kitni der me milega?',
      answer:
        'Plan select karo, main aapko apna UPI scanner bhej dunga. Bas pay karke screenshot yahin bhej dena — main check karke approve karunga aur 2-5 minute me yahin direct app mil jayega.',
      active: true,
    },
    {
      id: 'doubt_discount',
      category: 'trust',
      question: 'Bhai thoda discount kar do, price kam kar do',
      answer:
        'Price already sabse kam rakha hai bhai. Agar budget tight hai to sabse chhota starter plan le lo, pasand aaye to baad me bada plan upgrade kar lena.',
      active: true,
    },
  ],
};
