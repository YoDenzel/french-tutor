import type { ReadingStory, ScenePreset } from '../types';

export const SEED_READINGS: ReadingStory[] = [
  {
    id: '33333333-3333-4333-8333-000000000001',
    title: 'Un matin rue des Martyrs',
    subtitle: 'Короткая прогулка за круассаном и кофе в Париже — настоящее время, артикли и вежливые формулы.',
    level: 'A1',
    topic: 'Утро в городе',
    completed_at: null,
    score_correct: null,
    score_total: null,
    created_at: '2026-12-21T09:00:00Z',
    updated_at: '2026-12-21T09:00:00Z',
    body: {
      sentences: [
        {
          fr: 'Il est huit heures et la rue est encore calme.',
          ru: 'Восемь часов, и улица ещё спокойная.',
        },
        {
          fr: 'J’entre dans la petite boulangerie au coin de la rue.',
          ru: 'Я захожу в маленькую булочную на углу улицы.',
        },
        {
          fr: 'Ça sent le pain chaud et le beurre.',
          ru: 'Пахнет тёплым хлебом и сливочным маслом.',
        },
        {
          fr: '« Bonjour ! Je voudrais un croissant et une baguette, s’il vous plaît. »',
          ru: '«Здравствуйте! Мне бы круассан и багет, пожалуйста.»',
        },
        {
          fr: 'La boulangère sourit et me demande si je veux aussi un café.',
          ru: 'Булочница улыбается и спрашивает, хочу ли я также кофе.',
        },
        {
          fr: '« Oui, un allongé, merci beaucoup ! »',
          ru: '«Да, американо, большое спасибо!»',
        },
        {
          fr: 'Je paie trois euros cinquante et je m’assois sur le banc du parc.',
          ru: 'Я плачу три евро пятьдесят и сажусь на скамейку в парке.',
        },
      ],
      glossary: {
        heures: { lemma: 'une heure', pos: 'сущ. ж.р.', ru: 'час', note: '«h» немая, конечная «s» не читается: [ёр].' },
        rue: { lemma: 'la rue', pos: 'сущ. ж.р.', ru: 'улица', note: 'Женский род: la rue, dans la rue.' },
        encore: { lemma: 'encore', pos: 'нареч.', ru: 'ещё, всё ещё', note: 'Носовое «en» [ан-кор].' },
        calme: { lemma: 'calme', pos: 'прил.', ru: 'спокойный, тихий', note: 'Одинаковая форма для мужского и женского рода.' },
        entre: { lemma: 'entrer', pos: 'гл.', ru: 'входить', note: 'j’entre — глагол 1-й группы (-er), элизия перед гласной.' },
        petite: { lemma: 'petit / petite', pos: 'прил.', ru: 'маленькая', note: 'С -e в женском роде конечная «t» начинает звучать: [птит].' },
        boulangerie: { lemma: 'la boulangerie', pos: 'сущ. ж.р.', ru: 'булочная, пекарня', note: 'Чаще всего с предлогом à: à la boulangerie.' },
        coin: { lemma: 'le coin', pos: 'сущ. м.р.', ru: 'угол', note: 'au coin de = на углу (à + le → au).' },
        sent: { lemma: 'sentir', pos: 'гл.', ru: 'пахнет', note: 'Ça sent + существительное = пахнет чем-то. Конечная «t» немая.' },
        pain: { lemma: 'le pain', pos: 'сущ. м.р.', ru: 'хлеб', note: 'Носовое «ain» [пэн].' },
        chaud: { lemma: 'chaud / chaude', pos: 'прил.', ru: 'тёплый, горячий', note: 'В мужском роде «d» немая: [шо].' },
        beurre: { lemma: 'le beurre', pos: 'сущ. м.р.', ru: 'сливочное масло', note: 'Диграф «eu» читается округло [бёр].' },
        voudrais: { lemma: 'vouloir (cond.)', pos: 'гл.', ru: 'хотел(а) бы', note: 'Je voudrais — золотая вежливая формула заказа. Конечная «s» немая.' },
        baguette: { lemma: 'la baguette', pos: 'сущ. ж.р.', ru: 'багет', note: '«gu» перед e читается твёрдо [г], не [ж].' },
        boulangère: { lemma: 'la boulangère', pos: 'сущ. ж.р.', ru: 'булочница, пекарь', note: 'Муж. род: le boulanger, жен. род: la boulangère.' },
        sourit: { lemma: 'sourire', pos: 'гл.', ru: 'улыбается', note: 'il/elle sourit [су-ри], конечная «t» не читается.' },
        demande: { lemma: 'demander', pos: 'гл.', ru: 'спрашивает', note: 'me demande = спрашивает меня.' },
        veux: { lemma: 'vouloir', pos: 'гл.', ru: 'хочу', note: 'je veux [жё вё], конечная «x» немая.' },
        aussi: { lemma: 'aussi', pos: 'нареч.', ru: 'тоже, также', note: 'Диграф «au» = [о], двойная «ss» = глухой [с]: [о-си].' },
        allongé: { lemma: 'un café allongé', pos: 'выраж.', ru: 'кофе американо (удлинённый)', note: 'Во Франции так чаще всего заказывают не слишком крепкий чёрный кофе.' },
        paie: { lemma: 'payer', pos: 'гл.', ru: 'плачу', note: 'je paie [пэ] или je paye — обе формы правильные.' },
        cinquante: { lemma: 'cinquante', pos: 'числ.', ru: 'пятьдесят', note: 'trois euros cinquante = 3,50 €.' },
        assois: { lemma: 's’asseoir', pos: 'гл.', ru: 'сажусь', note: 'je m’assois [ма-суа] — возвратный глагол.' },
        banc: { lemma: 'le banc', pos: 'сущ. м.р.', ru: 'скамейка', note: 'Конечная «c» здесь немая: [бан].' },
        parc: { lemma: 'le parc', pos: 'сущ. м.р.', ru: 'парк', note: 'du parc = de + le parc (слияние предлога и артикля).' },
      },
      questions: [
        {
          prompt: 'Что герой покупает в булочной кроме круассана и багета?',
          options: ['Горячий шоколад', 'Кофе американо (un allongé)', 'Бутылку воды'],
          answerIndex: 1,
        },
        {
          prompt: 'Сколько стоит весь заказ?',
          options: ['2,50 €', '3,50 €', '5,30 €'],
          answerIndex: 1,
        },
      ],
    },
  },
  {
    id: '33333333-3333-4333-8333-000000000002',
    title: 'Deux chats sur le balcon',
    subtitle: 'Спокойный вечер дома: глаголы 1-й группы, отрицание pas de и множественное число.',
    level: 'A1',
    topic: 'Вечер дома',
    completed_at: null,
    score_correct: null,
    score_total: null,
    created_at: '2026-12-21T08:00:00Z',
    updated_at: '2026-12-21T08:00:00Z',
    body: {
      sentences: [
        {
          fr: 'Le soir, j’aime ouvrir la fenêtre de mon appartement.',
          ru: 'Вечером я люблю открывать окно в своей квартире.',
        },
        {
          fr: 'Mes deux chats arrivent tout de suite sur le balcon.',
          ru: 'Мои два кота сразу прибегают на балкон.',
        },
        {
          fr: 'Ils regardent les voitures et les lumières de la ville.',
          ru: 'Они смотрят на машины и огни города.',
        },
        {
          fr: 'Je prépare du thé, mais je n’ai pas de sucre aujourd’hui.',
          ru: 'Я завариваю чай, но сегодня у меня нет сахара.',
        },
        {
          fr: 'Ce n’est pas grave : j’ai un peu de miel.',
          ru: 'Не страшно: у меня есть немного мёда.',
        },
        {
          fr: 'Les chats ne bougent plus et ils écoutent le silence.',
          ru: 'Коты больше не двигаются и слушают тишину.',
        },
      ],
      glossary: {
        soir: { lemma: 'le soir', pos: 'сущ. м.р.', ru: 'вечер', note: 'Le soir = по вечерам / вечером (без предлога!).' },
        aime: { lemma: 'aimer', pos: 'гл.', ru: 'люблю', note: 'aimer + инфинитив = любить что-то делать.' },
        ouvrir: { lemma: 'ouvrir', pos: 'гл.', ru: 'открывать', note: 'Диграф «ou» [у]: [ув-рир].' },
        fenêtre: { lemma: 'la fenêtre', pos: 'сущ. ж.р.', ru: 'окно', note: 'Акцент ê часто хранит память о старой букве s (ср. англ. fenestra).' },
        appartement: { lemma: 'un appartement', pos: 'сущ. м.р.', ru: 'квартира', note: 'Окончание -ment в существительных и наречиях читается с носовым [ман]!' },
        chats: { lemma: 'le chat', pos: 'сущ. м.р.', ru: 'коты', note: 'Обе конечные «t» и «s» немые: [ша].' },
        arrivent: { lemma: 'arriver', pos: 'гл.', ru: 'приходят, прибегают', note: 'Глагольное -ent в 3-м лице мн.ч. ВСЕГДА немое: [а-рив].' },
        balcon: { lemma: 'le balcon', pos: 'сущ. м.р.', ru: 'балкон', note: 'Носовое «on» на конце: [баль-кон].' },
        regardent: { lemma: 'regarder', pos: 'гл.', ru: 'смотрят', note: 'Снова немое -ent: читается [рё-гард].' },
        voitures: { lemma: 'la voiture', pos: 'сущ. ж.р.', ru: 'машины', note: 'Диграф «oi» = [уа]: [вуа-тюр].' },
        lumières: { lemma: 'la lumière', pos: 'сущ. ж.р.', ru: 'огни, свет', note: 'è даёт открытый звук [э].' },
        ville: { lemma: 'la ville', pos: 'сущ. ж.р.', ru: 'город', note: 'Исключение: «ill» здесь читается как обычное [ль], [виль], не [вий].' },
        prépare: { lemma: 'préparer', pos: 'гл.', ru: 'готовлю, завариваю', note: 'Глагол 1-й группы: je prépare.' },
        thé: { lemma: 'le thé', pos: 'сущ. м.р.', ru: 'чай', note: 'du thé — частичный артикль для неисчисляемых напитков.' },
        sucre: { lemma: 'le sucre', pos: 'сущ. м.р.', ru: 'сахар', note: 'После отрицания pas частичный du превращается в de: pas de sucre.' },
        grave: { lemma: 'grave', pos: 'прил.', ru: 'серьёзно, страшно', note: 'Ce n’est pas grave — одно из самых частых разговорных выражений.' },
        miel: { lemma: 'le miel', pos: 'сущ. м.р.', ru: 'мёд', note: 'un peu de = немного чего-то (всегда просто de, без артикля).' },
        bougent: { lemma: 'bouger', pos: 'гл.', ru: 'двигаются', note: 'ne… plus = больше не. Окончание -ent немое: [буж].' },
        écoutent: { lemma: 'écouter', pos: 'гл.', ru: 'слушают', note: 'ils écoutent [иль з-э-кут] — связывание liaison на s + é.' },
      },
      questions: [
        {
          prompt: 'Почему герой добавляет в чай мёд?',
          options: ['Он не любит сахар', 'Сегодня дома нет сахара', 'Мёд принесли друзья'],
          answerIndex: 1,
        },
        {
          prompt: 'Что делают коты на балконе?',
          options: ['Спят на стуле', 'Смотрят на машины и огни города', 'Просят еду'],
          answerIndex: 1,
        },
      ],
    },
  },
  {
    id: '33333333-3333-4333-8333-000000000003',
    title: 'Le train de dix-huit heures',
    subtitle: 'Небольшое опоздание на вокзале: время, вопросы и модальные глаголы pouvoir / devoir.',
    level: 'A2',
    topic: 'В дороге',
    completed_at: null,
    score_correct: null,
    score_total: null,
    created_at: '2026-12-21T07:00:00Z',
    updated_at: '2026-12-21T07:00:00Z',
    body: {
      sentences: [
        {
          fr: 'J’arrive à la gare à dix-sept heures cinquante, un peu essoufflé.',
          ru: 'Я прихожу на вокзал в 17:50, слегка запыхавшись.',
        },
        {
          fr: 'Je regarde le grand panneau : le train pour Lyon a quinze minutes de retard.',
          ru: 'Я смотрю на большое табло: поезд до Лиона опаздывает на пятнадцать минут.',
        },
        {
          fr: '« Excusez-moi, est-ce que le quai est déjà affiché ? »',
          ru: '«Извините, платформа уже объявлена?»',
        },
        {
          fr: '« Pas encore, monsieur, il faut attendre cinq minutes. »',
          ru: '«Ещё нет, месье, нужно подождать пять минут.»',
        },
        {
          fr: 'Finalement, j’ai le temps d’acheter un journal et une bouteille d’eau.',
          ru: 'В итоге у меня есть время купить газету и бутылку воды.',
        },
        {
          fr: 'Je peux enfin respirer : ce voyage commence tranquillement.',
          ru: 'Наконец-то могу выдохнуть: эта поездка начинается спокойно.',
        },
      ],
      glossary: {
        gare: { lemma: 'la gare', pos: 'сущ. ж.р.', ru: 'вокзал', note: 'à la gare = на вокзале / на вокзал.' },
        essoufflé: { lemma: 'essoufflé', pos: 'прил.', ru: 'запыхавшийся', note: 'От souffle (дыхание).' },
        panneau: { lemma: 'le panneau', pos: 'сущ. м.р.', ru: 'табло, щит', note: 'Диграф «eau» всегда читается [о]: [па-но].' },
        retard: { lemma: 'le retard', pos: 'сущ. м.р.', ru: 'опоздание', note: 'avoir X minutes de retard = опаздывать на X минут.' },
        quai: { lemma: 'le quai', pos: 'сущ. м.р.', ru: 'платформа, набережная', note: 'Читается [кэ].' },
        déjà: { lemma: 'déjà', pos: 'нареч.', ru: 'уже', note: 'Обрати внимание на оба акцента: é и à.' },
        affiché: { lemma: 'afficher', pos: 'прич.', ru: 'выведен на табло, объявлен', note: 'Частое слово на французских вокзалах.' },
        faut: { lemma: 'falloir', pos: 'гл.', ru: 'нужно, надо', note: 'il faut + инфинитив = нужно сделать что-то. Безличный оборот.' },
        attendre: { lemma: 'attendre', pos: 'гл.', ru: 'ждать', note: 'Без предлога: attendre le train (ждать поезд).' },
        temps: { lemma: 'le temps', pos: 'сущ. м.р.', ru: 'время', note: 'avoir le temps de + инфинитив. «ps» на конце немые: [тан].' },
        journal: { lemma: 'le journal', pos: 'сущ. м.р.', ru: 'газета', note: 'Во мн.ч.: les journaux.' },
        bouteille: { lemma: 'la bouteille', pos: 'сущ. ж.р.', ru: 'бутылка', note: 'une bouteille d’eau = бутылка воды.' },
        peux: { lemma: 'pouvoir', pos: 'гл.', ru: 'могу', note: 'je peux + инфинитив.' },
        enfin: { lemma: 'enfin', pos: 'нареч.', ru: 'наконец-то', note: 'Два носовых звука: [ан-фэн].' },
        tranquillement: { lemma: 'tranquillement', pos: 'нареч.', ru: 'спокойно', note: 'Наречие на -ment (читается [ман], в отличие от глаголов!).' },
      },
      questions: [
        {
          prompt: 'На сколько минут опаздывает поезд до Лиона?',
          options: ['На 5 минут', 'На 15 минут', 'На 50 минут'],
          answerIndex: 1,
        },
        {
          prompt: 'Что герой успевает купить перед отправлением?',
          options: ['Кофе и билет', 'Газету и бутылку воды', 'Сэндвич и книгу'],
          answerIndex: 1,
        },
      ],
    },
  },
];

export const SCENE_PRESETS: ScenePreset[] = [
  {
    slug: 'cafe-terrasse',
    title: 'Кофе и круассан на террасе',
    level: 'A1',
    partner_name: 'Camille',
    partner_role: 'официантка в парижском бистро',
    setting: 'Субботнее утро. Ты садишься на террасе и хочешь заказать кофе, что-нибудь к нему и в конце попросить счёт.',
    openerFr: 'Bonjour ! Installez-vous où vous voulez. Qu’est-ce que je vous sers ce matin ?',
    openerRu: 'Здравствуйте! Садитесь куда удобно. Что вам принести этим утром?',
    openerHints: [
      'Bonjour ! Je voudrais un café allongé et un croissant, s’il vous plaît.',
      'Bonjour, est-ce que vous avez du thé vert ?',
    ],
  },
  {
    slug: 'boulangerie',
    title: 'Утром в булочной',
    level: 'A1',
    partner_name: 'Julien',
    partner_role: 'пекарь в квартальной boulangerie',
    setting: 'Ты зашёл за свежим хлебом, хочешь узнать, что только что из печи, и расплатиться картой.',
    openerFr: 'Bonjour ! La baguette tradition vient juste de sortir du four. Vous prenez quoi aujourd’hui ?',
    openerRu: 'Здравствуйте! Багет «традисьон» только что из печи. Что возьмёте сегодня?',
    openerHints: [
      'Bonjour ! Je prends une baguette tradition et deux pains au chocolat.',
      'Est-ce que je peux payer par carte ?',
    ],
  },
  {
    slug: 'direction-metro',
    title: 'Спросить дорогу до метро',
    level: 'A1',
    partner_name: 'Sophie',
    partner_role: 'прохожая в центре Лиона',
    setting: 'Ты идёшь пешком к станции метро и хочешь уточнить дорогу и сколько минут идти.',
    openerFr: 'Oui, bonjour ! Vous cherchez quelque chose dans le quartier ?',
    openerRu: 'Да, здравствуйте! Вы что-то ищете в этом районе?',
    openerHints: [
      'Excusez-moi, où est la station de métro, s’il vous plaît ?',
      'C’est loin d’ici ? C’est à combien de minutes à pied ?',
    ],
  },
  {
    slug: 'pharmacie',
    title: 'В аптеке: усталость и голова',
    level: 'A2',
    partner_name: 'Marc',
    partner_role: 'фармацевт',
    setting: 'У тебя с утра болит голова после перелёта. Объясни симптом и уточни, как принимать лекарство.',
    openerFr: 'Bonjour ! Comment puis-je vous aider aujourd’hui ?',
    openerRu: 'Здравствуйте! Чем я могу вам помочь сегодня?',
    openerHints: [
      'Bonjour, j’ai mal à la tête depuis ce matin.',
      'Est-ce que vous avez quelque chose sans ordonnance ?',
    ],
  },
  {
    slug: 'diner-amis',
    title: 'Знакомство на ужине у друзей',
    level: 'A2',
    partner_name: 'Léa',
    partner_role: 'подруга хозяев вечера',
    setting: 'Вы оказались рядом за столом на домашнем ужине. Расскажи, откуда ты, чем занимаешься и как учишь французский.',
    openerFr: 'Salut ! On ne se connaît pas encore, je m’appelle Léa. Tu es un ami de Thomas ?',
    openerRu: 'Привет! Мы ещё не знакомы, меня зовут Леа. Ты друг Тома?',
    openerHints: [
      'Salut Léa ! Moi c’est Denis, enchanté.',
      'J’habite à Tbilissi et j’apprends le français depuis peu.',
    ],
  },
  {
    slug: 'hotel-checkin',
    title: 'Заселение в небольшой отель',
    level: 'A2',
    partner_name: 'Antoine',
    partner_role: 'портье в отеле в Ницце',
    setting: 'Ты приехал в отель по брони, хочешь уточнить время завтрака и пароль от Wi-Fi.',
    openerFr: 'Bonsoir et bienvenue à l’Hôtel des Palmiers ! Vous avez une réservation ?',
    openerRu: 'Добрый вечер и добро пожаловать в отель «Де Пальмье»! У вас есть бронь?',
    openerHints: [
      'Bonsoir ! Oui, j’ai une réservation au nom de Denis pour deux nuits.',
      'À quelle heure est le petit-déjeuner demain matin ?',
    ],
  },
];

export interface DiagnosticProbeDef {
  id: string;
  kind: 'choice' | 'translate' | 'listen_type' | 'free';
  title: string;
  prompt: string;
  hintRu?: string;
  audio?: string;
  options?: string[];
}

export const DIAGNOSTIC_PROBES: DiagnosticProbeDef[] = [
  {
    id: 'diag-reading',
    kind: 'choice',
    title: 'Чтение и немые окончания',
    prompt: 'Как звучит фраза «Ils parlent français» в живой речи?',
    options: [
      '«иль парль франсэ» (окончание -ent немое)',
      '«ильс парлент франсэз» (читаются все буквы)',
      '«иль парлон франсэ» (-ent читается в нос)',
      'Пока не знаю — хочу разобраться',
    ],
  },
  {
    id: 'diag-translate-neg',
    kind: 'translate',
    title: 'Артикли и отрицание',
    prompt: 'Переведи на французский: «У меня нет машины, но у меня есть два кота».',
    hintRu: 'Пиши как чувствуешь — можно без идеальных акцентов, это помогает точно оценить уровень.',
  },
  {
    id: 'diag-listen',
    kind: 'listen_type',
    title: 'На слух',
    prompt: 'Послушай фразу и запиши её по-французски (или переведи на русский, если не уверен в написании).',
    audio: 'Où allez-vous ce soir ?',
    hintRu: 'Можно прослушать несколько раз, в том числе медленно.',
  },
  {
    id: 'diag-free',
    kind: 'free',
    title: 'Коротко о себе',
    prompt: 'Напиши 2–3 предложения по-французски о себе: где живёшь, что любишь делать вечером или зачем учишь язык.',
    hintRu: 'Даже 1 простая фраза даст тьютору отличную точку опоры. Если совсем с нуля — напиши «пока с нуля».',
  },
];

export const INTEREST_PRESETS = [
  'Кафе и еда',
  'Путешествия',
  'Кино и книги',
  'Работа и технологии',
  'Повседневный город',
  'Друзья и разговоры',
];
