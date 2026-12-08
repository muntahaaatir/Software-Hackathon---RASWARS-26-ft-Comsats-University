/**
 * RepoLens — interface languages: English, Urdu, Hindi, Chinese, Japanese, German.
 * Menus, headings, buttons and labels are translated. Repository content (commit messages,
 * code, file names) and long explanations stay as they are. Feature names such as
 * “Time Machine” are product names and are not translated.
 * Translations were drafted with AI help; native speakers should review them.
 */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'ur', name: 'اردو', dir: 'rtl' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'zh', name: '中文' },
  { code: 'ja', name: '日本語' },
  { code: 'de', name: 'Deutsch' },
];
const ORDER = ['ur', 'hi', 'zh', 'ja', 'de'];

// English text → [Urdu, Hindi, Chinese, Japanese, German]
const T = {
  // header
  'What it does': ['یہ کیا کرتا ہے', 'यह क्या करता है', '功能介绍', 'できること', 'Was es kann'],
  'Every repository': ['ہر ریپوزٹری', 'हर रिपॉज़िटरी', '每个仓库', 'どのリポジトリにも', 'Jedes Repository'],
  'has a story.': ['کی ایک کہانی ہے۔', 'की एक कहानी है।', '都有一个故事。', '物語がある。', 'hat eine Geschichte.'],
  'We help you read it.': ['ہم اسے پڑھنے میں آپ کی مدد کرتے ہیں۔', 'हम उसे पढ़ने में आपकी मदद करते हैं।', '我们帮你读懂它。', '私たちが読み解きます。', 'Wir helfen dir, sie zu lesen.'],
  'Log in · Sign up': ['لاگ اِن · سائن اَپ', 'लॉग इन · साइन अप', '登录 · 注册', 'ログイン · 登録', 'Anmelden · Registrieren'],
  'What RepoLens is': ['ریپولینز کیا ہے', 'RepoLens क्या है', 'RepoLens 是什么', 'RepoLens とは', 'Was RepoLens ist'],
  'Our mission': ['ہمارا مقصد', 'हमारा मिशन', '我们的使命', '私たちの使命', 'Unsere Mission'],
  'What you can do here': ['یہاں آپ کیا کر سکتے ہیں', 'यहाँ आप क्या कर सकते हैं', '你可以在这里做什么', 'ここでできること', 'Was du hier tun kannst'],
  'Four questions, one link.': ['چار سوال، ایک لنک۔', 'चार सवाल, एक लिंक।', '四个问题，一个链接。', '4 つの質問、1 つのリンク。', 'Vier Fragen, ein Link.'],
  'For everyone': ['سب کے لیے', 'सबके लिए', '面向所有人', 'すべての人へ', 'Für alle'],
  'How this was decided': ['یہ کیسے طے ہوا', 'यह कैसे तय हुआ', '我们如何做决定', 'こうして決めました', 'Wie das entschieden wurde'],
  'Close': ['بند کریں', 'बंद करें', '关闭', '閉じる', 'Schließen'],
  'Explore a repo': ['ریپو دیکھیں', 'रिपो देखें', '浏览仓库', 'リポジトリを見る', 'Repo erkunden'],
  'Features': ['خصوصیات', 'सुविधाएँ', '功能', '機能', 'Funktionen'],
  'Git Academy': ['گِٹ اکیڈمی', 'गिट अकादमी', 'Git 学院', 'Git アカデミー', 'Git-Akademie'],
  'Teacher Studio': ['ٹیچر اسٹوڈیو', 'टीचर स्टूडियो', '教师工作室', '教師スタジオ', 'Lehrer-Studio'],
  'Why GitHub': ['گِٹ ہب کیوں', 'GitHub क्यों', '为什么用 GitHub', 'なぜ GitHub', 'Warum GitHub'],
  'Pricing': ['قیمتیں', 'कीमतें', '价格', '料金', 'Preise'],
  'About us': ['ہمارے بارے میں', 'हमारे बारे में', '关于我们', '私たちについて', 'Über uns'],
  'Log in': ['لاگ اِن', 'लॉग इन', '登录', 'ログイン', 'Anmelden'],
  'Sign up': ['سائن اَپ', 'साइन अप', '注册', '登録', 'Registrieren'],
  'Log out': ['لاگ آؤٹ', 'लॉग आउट', '退出', 'ログアウト', 'Abmelden'],
  'Menu': ['مینو', 'मेनू', '菜单', 'メニュー', 'Menü'],
  'Skip to content': ['مواد پر جائیں', 'सामग्री पर जाएँ', '跳到内容', '本文へ移動', 'Zum Inhalt'],
  // footer
  'Popular tools': ['مقبول ٹولز', 'लोकप्रिय टूल', '常用工具', '人気のツール', 'Beliebte Werkzeuge'],
  'Explore': ['دیکھیں', 'खोजें', '浏览', '探索', 'Erkunden'],
  'Learn': ['سیکھیں', 'सीखें', '学习', '学ぶ', 'Lernen'],
  'Teach': ['پڑھائیں', 'पढ़ाएँ', '教学', '教える', 'Unterrichten'],
  'Account': ['اکاؤنٹ', 'खाता', '账户', 'アカウント', 'Konto'],
  'Explore a repository': ['کسی ریپوزٹری کو دیکھیں', 'कोई रिपॉज़िटरी देखें', '浏览一个仓库', 'リポジトリを探索', 'Ein Repository erkunden'],
  'Commit history': ['کمٹ کی تاریخ', 'कमिट इतिहास', '提交历史', 'コミット履歴', 'Commit-Verlauf'],
  'Files and Time Machine': ['فائلیں اور Time Machine', 'फ़ाइलें और Time Machine', '文件与 Time Machine', 'ファイルと Time Machine', 'Dateien und Time Machine'],
  'Command explainer': ['کمانڈ کی وضاحت', 'कमांड समझाने वाला', '命令解释器', 'コマンド解説', 'Befehlserklärer'],
  'Commit message coach': ['کمٹ میسج کوچ', 'कमिट संदेश कोच', '提交信息教练', 'コミットメッセージ・コーチ', 'Commit-Nachrichten-Coach'],
  'Undo a mistake': ['غلطی واپس لیں', 'गलती पलटें', '撤销错误', 'ミスを取り消す', 'Fehler rückgängig machen'],
  'Cheat sheet': ['خلاصہ شیٹ', 'चीट शीट', '速查表', 'チートシート', 'Spickzettel'],
  'Glossary': ['لغت', 'शब्दावली', '术语表', '用語集', 'Glossar'],
  'Course roadmap': ['کورس کا خاکہ', 'कोर्स रोडमैप', '课程路线图', 'コースのロードマップ', 'Kursfahrplan'],
  'Quiz maker': ['کوئز بنائیں', 'क्विज़ मेकर', '测验制作', 'クイズ作成', 'Quiz-Ersteller'],
  'Quiz tracker': ['کوئز ٹریکر', 'क्विज़ ट्रैकर', '测验跟踪', 'クイズの記録', 'Quiz-Auswertung'],
  'Assignment checker': ['اسائنمنٹ چیکر', 'असाइनमेंट जाँचक', '作业检查', '課題チェッカー', 'Aufgabenprüfer'],
  'Lab activities': ['لیب سرگرمیاں', 'लैब गतिविधियाँ', '实验课活动', '実習アクティビティ', 'Laborübungen'],
  'Create account': ['اکاؤنٹ بنائیں', 'खाता बनाएँ', '创建账户', 'アカウント作成', 'Konto erstellen'],
  'Your dashboard': ['آپ کا ڈیش بورڈ', 'आपका डैशबोर्ड', '你的主页', 'ダッシュボード', 'Dein Dashboard'],
  'Roles': ['کردار', 'भूमिकाएँ', '角色', '役割', 'Rollen'],
  'About Team Scubatronics': ['ٹیم اسکوبا ٹرانکس کے بارے میں', 'टीम स्कूबाट्रॉनिक्स के बारे में', '关于 Scubatronics 团队', 'チーム Scubatronics について', 'Über Team Scubatronics'],
  'Privacy policy': ['رازداری کی پالیسی', 'गोपनीयता नीति', '隐私政策', 'プライバシーポリシー', 'Datenschutzerklärung'],
  'Cookies and data storage': ['کوکیز اور ڈیٹا اسٹوریج', 'कुकीज़ और डेटा भंडारण', 'Cookie 与数据存储', 'Cookie とデータ保存', 'Cookies und Datenspeicherung'],
  'Terms of use': ['استعمال کی شرائط', 'उपयोग की शर्तें', '使用条款', '利用規約', 'Nutzungsbedingungen'],
  'How we use AI': ['ہم AI کیسے استعمال کرتے ہیں', 'हम AI का उपयोग कैसे करते हैं', '我们如何使用 AI', 'AI の使い方', 'Wie wir KI nutzen'],
  // home
  'Bring any repository into focus.': ['کسی بھی ریپوزٹری کو واضح طور پر دیکھیں۔', 'किसी भी रिपॉज़िटरी को साफ़-साफ़ देखें।', '让任何仓库一目了然。', 'どんなリポジトリもはっきり見える。', 'Jedes Repository scharf im Blick.'],
  'Paste a public GitHub link and see what the project does, how it was built, how its parts connect and how it changed over time. Every answer links to the commit or file that proves it.': [
    'کسی عوامی گِٹ ہب لنک کو پیسٹ کریں اور دیکھیں کہ پروجیکٹ کیا کرتا ہے، کیسے بنا، اس کے حصے کیسے جڑے ہیں اور وقت کے ساتھ کیسے بدلا۔ ہر جواب اُس کمٹ یا فائل سے جڑا ہوتا ہے جو اسے ثابت کرتی ہے۔',
    'कोई सार्वजनिक GitHub लिंक पेस्ट करें और देखें कि प्रोजेक्ट क्या करता है, कैसे बना, उसके हिस्से कैसे जुड़े हैं और समय के साथ कैसे बदला। हर जवाब उस कमिट या फ़ाइल से जुड़ा है जो उसे साबित करती है।',
    '粘贴一个公开的 GitHub 链接，即可了解项目做什么、如何构建、各部分如何连接以及如何随时间变化。每个答案都链接到证明它的提交或文件。',
    '公開 GitHub リンクを貼り付けると、プロジェクトが何をするのか、どう作られたのか、各部分がどうつながり、どう変化してきたのかがわかります。すべての答えに、根拠となるコミットやファイルへのリンクが付きます。',
    'Füge einen öffentlichen GitHub-Link ein und sieh, was das Projekt macht, wie es gebaut wurde, wie seine Teile zusammenhängen und wie es sich verändert hat. Jede Antwort verlinkt den Commit oder die Datei, die sie belegt.'],
  'We check the link as you type.': ['ہم ٹائپ کرتے ہی لنک چیک کرتے ہیں۔', 'हम टाइप करते समय लिंक जाँचते हैं।', '输入时我们会检查链接。', '入力中にリンクを確認します。', 'Wir prüfen den Link beim Tippen.'],
  'Try the hackathon repos:': ['ہیکاتھون ریپوز آزمائیں:', 'हैकाथॉन रिपो आज़माएँ:', '试试黑客松仓库：', 'ハッカソンのリポジトリを試す：', 'Probiere die Hackathon-Repos:'],
  'Everything a repository can tell you': ['ایک ریپوزٹری آپ کو جو کچھ بتا سکتی ہے', 'एक रिपॉज़िटरी आपको जो कुछ बता सकती है', '仓库能告诉你的一切', 'リポジトリが教えてくれるすべて', 'Alles, was ein Repository dir verrät'],
  'Try it on the Book Store repo': ['بک اسٹور ریپو پر آزمائیں', 'बुक स्टोर रिपो पर आज़माएँ', '在 Book Store 仓库上试试', 'Book Store リポジトリで試す', 'Am Book-Store-Repo ausprobieren'],
  'Understand the project': ['پروجیکٹ کو سمجھیں', 'प्रोजेक्ट समझें', '了解项目', 'プロジェクトを理解する', 'Das Projekt verstehen'],
  'Trace how it evolved': ['دیکھیں یہ کیسے بڑھا', 'देखें यह कैसे विकसित हुआ', '追溯它的演变', '進化をたどる', 'Die Entwicklung verfolgen'],
  'Read every commit': ['ہر کمٹ پڑھیں', 'हर कमिट पढ़ें', '阅读每个提交', 'すべてのコミットを読む', 'Jeden Commit lesen'],
  'See how it connects': ['دیکھیں حصے کیسے جڑے ہیں', 'देखें हिस्से कैसे जुड़े हैं', '查看各部分如何连接', 'つながりを見る', 'Zusammenhänge sehen'],
  'Why put your project on GitHub?': ['اپنا پروجیکٹ گِٹ ہب پر کیوں رکھیں؟', 'अपना प्रोजेक्ट GitHub पर क्यों रखें?', '为什么把项目放到 GitHub？', 'なぜプロジェクトを GitHub に置くのか？', 'Warum dein Projekt auf GitHub?'],
  'Three ways to use RepoLens': ['ریپولینز استعمال کرنے کے تین طریقے', 'RepoLens इस्तेमाल करने के तीन तरीके', '使用 RepoLens 的三种方式', 'RepoLens の 3 つの使い方', 'Drei Arten, RepoLens zu nutzen'],
  'Choose your role when you sign up. Each one gets its own dashboard and tools.': ['سائن اپ کرتے وقت اپنا کردار چنیں۔ ہر کردار کا اپنا ڈیش بورڈ اور ٹولز ہیں۔', 'साइन अप करते समय अपनी भूमिका चुनें। हर भूमिका का अपना डैशबोर्ड और टूल हैं।', '注册时选择你的角色。每个角色都有自己的主页和工具。', '登録時に役割を選んでください。役割ごとに専用のダッシュボードとツールがあります。', 'Wähle bei der Registrierung deine Rolle. Jede hat ihr eigenes Dashboard und eigene Werkzeuge.'],
  'Student with a class code': ['کلاس کوڈ والے طالب علم', 'क्लास कोड वाले छात्र', '持有班级代码的学生', 'クラスコードを持つ学生', 'Schüler/Student mit Klassencode'],
  'Student with class code': ['کلاس کوڈ والے طالب علم', 'क्लास कोड वाले छात्र', '持有班级代码的学生', 'クラスコードを持つ学生', 'Schüler/Student mit Klassencode'],
  'Hobbyist / Professional': ['شوقیہ / پیشہ ور', 'शौक़िया / पेशेवर', '爱好者 / 专业人士', 'ホビイスト / プロ', 'Hobby / Profi'],
  'Teacher': ['استاد', 'शिक्षक', '教师', '教師', 'Lehrkraft'],
  'Student': ['طالب علم', 'छात्र', '学生', '学生', 'Lernende'],
  'Classroom': ['کلاس روم', 'कक्षा', '班级', '教室', 'Klasse'],
  'See Teacher Studio': ['ٹیچر اسٹوڈیو دیکھیں', 'टीचर स्टूडियो देखें', '查看教师工作室', '教師スタジオを見る', 'Lehrer-Studio ansehen'],
  'Free for learners. Fair for teams.': ['سیکھنے والوں کے لیے مفت۔ ٹیموں کے لیے مناسب۔', 'सीखने वालों के लिए मुफ़्त। टीमों के लिए उचित।', '学习者免费，团队公平定价。', '学ぶ人は無料。チームには適正価格。', 'Kostenlos zum Lernen. Fair für Teams.'],
  'Students never pay. Teams and schools fund the product.': ['طلبہ کبھی ادائیگی نہیں کرتے۔ ٹیمیں اور اسکول خرچ اٹھاتے ہیں۔', 'छात्र कभी भुगतान नहीं करते। टीमें और स्कूल खर्च उठाते हैं।', '学生永远免费，由团队和学校支持产品。', '学生は無料。チームと学校が費用を負担します。', 'Lernende zahlen nie. Teams und Schulen finanzieren das Produkt.'],
  'Free': ['مفت', 'मुफ़्त', '免费', '無料', 'Kostenlos'],
  'Create a free account': ['مفت اکاؤنٹ بنائیں', 'मुफ़्त खाता बनाएँ', '创建免费账户', '無料アカウントを作成', 'Kostenloses Konto erstellen'],
  'Start free trial': ['مفت آزمائش شروع کریں', 'मुफ़्त ट्रायल शुरू करें', '开始免费试用', '無料トライアルを開始', 'Kostenlos testen'],
  'Open Teacher Studio': ['ٹیچر اسٹوڈیو کھولیں', 'टीचर स्टूडियो खोलें', '打开教师工作室', '教師スタジオを開く', 'Lehrer-Studio öffnen'],
  'How RepoLens and Iris use AI': ['ریپولینز اور آئرس AI کیسے استعمال کرتے ہیں', 'RepoLens और Iris AI का उपयोग कैसे करते हैं', 'RepoLens 和 Iris 如何使用 AI', 'RepoLens と Iris の AI の使い方', 'Wie RepoLens und Iris KI nutzen'],
  // auth
  'Name': ['نام', 'नाम', '姓名', '名前', 'Name'],
  'Email': ['ای میل', 'ईमेल', '电子邮箱', 'メールアドレス', 'E-Mail'],
  'Password': ['پاس ورڈ', 'पासवर्ड', '密码', 'パスワード', 'Passwort'],
  'Choose your role': ['اپنا کردار چنیں', 'अपनी भूमिका चुनें', '选择你的角色', '役割を選ぶ', 'Wähle deine Rolle'],
  '(optional)': ['(اختیاری)', '(वैकल्पिक)', '（可选）', '（任意）', '(optional)'],
  'Keep me logged in for 30 days': ['مجھے 30 دن تک لاگ اِن رکھیں', 'मुझे 30 दिन तक लॉग इन रखें', '保持登录 30 天', '30 日間ログインしたままにする', '30 Tage angemeldet bleiben'],
  'At least 8 characters, with a number, capital or symbol.': ['کم از کم 8 حروف، ایک عدد، بڑا حرف یا علامت کے ساتھ۔', 'कम से कम 8 अक्षर, एक अंक, बड़ा अक्षर या चिह्न के साथ।', '至少 8 个字符，包含数字、大写字母或符号。', '8 文字以上で、数字・大文字・記号のいずれかを含めてください。', 'Mindestens 8 Zeichen, mit Zahl, Großbuchstabe oder Sonderzeichen.'],
  'One account, set up for how you use Git.': ['ایک اکاؤنٹ، آپ کے گِٹ استعمال کے مطابق۔', 'एक खाता, आपके Git उपयोग के हिसाब से।', '一个账户，按你使用 Git 的方式设置。', 'あなたの Git の使い方に合わせたアカウント。', 'Ein Konto, passend zu deiner Git-Nutzung.'],
  // explore
  'Analyse': ['تجزیہ کریں', 'विश्लेषण करें', '分析', '分析する', 'Analysieren'],
  'Snapshot': ['جھلک', 'झलक', '概览', 'スナップショット', 'Überblick'],
  'Story': ['کہانی', 'कहानी', '故事', 'ストーリー', 'Geschichte'],
  'History': ['تاریخ', 'इतिहास', '历史', '履歴', 'Verlauf'],
  'Compare': ['موازنہ', 'तुलना', '比较', '比較', 'Vergleichen'],
  'Files': ['فائلیں', 'फ़ाइलें', '文件', 'ファイル', 'Dateien'],
  'Dependency map': ['انحصار کا نقشہ', 'निर्भरता मानचित्र', '依赖关系图', '依存関係マップ', 'Abhängigkeitskarte'],
  'Insights': ['بصیرت', 'अंतर्दृष्टि', '洞察', 'インサイト', 'Einblicke'],
  'Reading plan': ['پڑھنے کا منصوبہ', 'पढ़ने की योजना', '阅读计划', '読む順番', 'Leseplan'],
  'Ask Iris': ['آئرس سے پوچھیں', 'Iris से पूछें', '问问 Iris', 'Iris に聞く', 'Iris fragen'],
  'Save to my account': ['میرے اکاؤنٹ میں محفوظ کریں', 'मेरे खाते में सहेजें', '保存到我的账户', 'アカウントに保存', 'In meinem Konto speichern'],
  'What this project does': ['یہ پروجیکٹ کیا کرتا ہے', 'यह प्रोजेक्ट क्या करता है', '这个项目做什么', 'このプロジェクトの目的', 'Was dieses Projekt macht'],
  'Repository snapshot': ['ریپوزٹری کی جھلک', 'रिपॉज़िटरी की झलक', '仓库概览', 'リポジトリの概要', 'Repository-Überblick'],
  'Language mix': ['زبانوں کا تناسب', 'भाषाओं का अनुपात', '语言构成', '言語の内訳', 'Sprachmix'],
  'Tech stack': ['ٹیک اسٹیک', 'टेक स्टैक', '技术栈', '技術スタック', 'Tech-Stack'],
  'Docs health': ['دستاویزات کی صحت', 'दस्तावेज़ों की स्थिति', '文档健康度', 'ドキュメントの充実度', 'Doku-Zustand'],
  'Entry points': ['آغاز کی فائلیں', 'शुरुआती फ़ाइलें', '入口文件', 'エントリーポイント', 'Einstiegspunkte'],
  'Configuration guide': ['کنفیگریشن گائیڈ', 'कॉन्फ़िगरेशन गाइड', '配置文件指南', '設定ファイルガイド', 'Konfigurationsleitfaden'],
  'Recent activity': ['حالیہ سرگرمی', 'हाल की गतिविधि', '近期活动', '最近の活動', 'Letzte Aktivität'],
  'How it began': ['آغاز کیسے ہوا', 'शुरुआत कैसे हुई', '项目如何开始', '始まり', 'Wie es begann'],
  'Latest changes': ['تازہ ترین تبدیلیاں', 'नवीनतम बदलाव', '最新更改', '最新の変更', 'Neueste Änderungen'],
  'Biggest changes': ['سب سے بڑی تبدیلیاں', 'सबसे बड़े बदलाव', '最大的更改', '最大の変更', 'Größte Änderungen'],
  'Bug fixes': ['خرابیوں کی درستی', 'बग सुधार', '错误修复', 'バグ修正', 'Fehlerbehebungen'],
  'Find': ['تلاش کریں', 'खोजें', '查找', '検索', 'Finden'],
  'Ask': ['پوچھیں', 'पूछें', '提问', '質問', 'Fragen'],
  'Try asking': ['یہ پوچھ کر دیکھیں', 'यह पूछकर देखें', '试着问', '質問の例', 'Frag zum Beispiel'],
  'Changed files': ['بدلی گئی فائلیں', 'बदली गई फ़ाइलें', '更改的文件', '変更されたファイル', 'Geänderte Dateien'],
  'Two branches': ['دو برانچیں', 'दो ब्रांच', '两个分支', '2 つのブランチ', 'Zwei Branches'],
  'Two commits': ['دو کمٹس', 'दो कमिट', '两个提交', '2 つのコミット', 'Zwei Commits'],
  // dashboards and studio
  'Classes and students': ['کلاسیں اور طلبہ', 'कक्षाएँ और छात्र', '班级与学生', 'クラスと学生', 'Klassen und Lernende'],
  'Create a class': ['کلاس بنائیں', 'कक्षा बनाएँ', '创建班级', 'クラスを作成', 'Klasse erstellen'],
  'Students': ['طلبہ', 'छात्र', '学生', '学生', 'Lernende'],
  'My class': ['میری کلاس', 'मेरी कक्षा', '我的班级', '私のクラス', 'Meine Klasse'],
  'Quizzes from your teacher': ['آپ کے استاد کے کوئز', 'आपके शिक्षक के क्विज़', '老师布置的测验', '先生からのクイズ', 'Quizze von deiner Lehrkraft'],
  'Your workspace': ['آپ کا ورک اسپیس', 'आपका वर्कस्पेस', '你的工作区', 'ワークスペース', 'Dein Arbeitsbereich'],
  'Project tools': ['پروجیکٹ ٹولز', 'प्रोजेक्ट टूल', '项目工具', 'プロジェクトツール', 'Projektwerkzeuge'],
  'GitHub profile checklist': ['گِٹ ہب پروفائل چیک لسٹ', 'GitHub प्रोफ़ाइल चेकलिस्ट', 'GitHub 个人主页清单', 'GitHub プロフィールのチェックリスト', 'GitHub-Profil-Checkliste'],
  'Your classes': ['آپ کی کلاسیں', 'आपकी कक्षाएँ', '你的班级', 'あなたのクラス', 'Deine Klassen'],
  'Profile': ['پروفائل', 'प्रोफ़ाइल', '个人资料', 'プロフィール', 'Profil'],
  'Delete account': ['اکاؤنٹ حذف کریں', 'खाता हटाएँ', '删除账户', 'アカウント削除', 'Konto löschen'],
  'Join class': ['کلاس میں شامل ہوں', 'कक्षा से जुड़ें', '加入班级', 'クラスに参加', 'Klasse beitreten'],
  'Take quiz': ['کوئز دیں', 'क्विज़ दें', '参加测验', 'クイズを受ける', 'Quiz starten'],
  'Saved repositories': ['محفوظ ریپوزٹریز', 'सहेजी गई रिपॉज़िटरी', '已保存的仓库', '保存したリポジトリ', 'Gespeicherte Repositories'],
  'Open': ['کھولیں', 'खोलें', '打开', '開く', 'Öffnen'],
  'Save profile': ['پروفائل محفوظ کریں', 'प्रोफ़ाइल सहेजें', '保存资料', 'プロフィールを保存', 'Profil speichern'],
  // info
  'Privacy, cookies and data': ['رازداری، کوکیز اور ڈیٹا', 'गोपनीयता, कुकीज़ और डेटा', '隐私、Cookie 与数据', 'プライバシー・Cookie・データ', 'Datenschutz, Cookies und Daten'],
};

const STORE_KEY = 'repolens_lang';
const FONTS = {
  ur: 'Noto+Nastaliq+Urdu:wght@400;600',
  hi: 'Noto+Sans+Devanagari:wght@400;600',
  zh: 'Noto+Sans+SC:wght@400;600',
  ja: 'Noto+Sans+JP:wght@400;600',
};

export function currentLang() {
  try { const l = JSON.parse(localStorage.getItem(STORE_KEY)); return LANGUAGES.some((x) => x.code === l) ? l : 'en'; } catch { return 'en'; }
}

let lang = 'en';
const originals = new WeakMap();      // text node → original English
const attrOriginals = new WeakMap();  // element → { attr: English }
const ATTRS = ['placeholder', 'aria-label', 'title'];
const SKIP = 'script, style, code, pre, textarea, kbd, .diff, .graph, [translate="no"], .readme-quote, .ref, .msg-user, .msg-bot';

function tr(en) {
  if (lang === 'en') return null;
  const row = T[en];
  return row ? row[ORDER.indexOf(lang)] : null;
}

function translateText(node) {
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  let en = originals.get(node);
  const text = node.nodeValue;
  if (en === undefined) {
    const key = text.trim();
    if (!key || !T[key]) return;
    en = key;
    originals.set(node, en);
  } else if (text.trim() !== en && text.trim() !== (tr(en) || '') && !Object.values(T[en] || []).includes(text.trim())) {
    // The app changed this text since we translated it: start again from the new text.
    originals.delete(node);
    return translateText(node);
  }
  const next = tr(en) || en;
  const lead = text.match(/^\s*/)[0];
  const trail = text.match(/\s*$/)[0];
  if (text.trim() !== next) node.nodeValue = `${lead}${next}${trail}`;
}

function translateAttrs(el) {
  if (el.closest(SKIP) && !el.matches('input, select, button')) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const saved = attrOriginals.get(el) || {};
    if (!(a in saved)) { saved[a] = el.getAttribute(a); attrOriginals.set(el, saved); }
    const en = saved[a];
    const t = T[en] ? tr(en) : null;
    el.setAttribute(a, t || en);
  }
}

function walk(root) {
  if (root.nodeType === 3) { translateText(root); return; }
  if (root.nodeType !== 1) return;
  translateAttrs(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = it.nextNode(); n; n = it.nextNode()) (n.nodeType === 3 ? translateText(n) : translateAttrs(n));
}

function applyDocument() {
  const def = LANGUAGES.find((l) => l.code === lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = def.dir || 'ltr';
  if (FONTS[lang] && !document.getElementById(`font-${lang}`)) {
    const link = Object.assign(document.createElement('link'), { id: `font-${lang}`, rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${FONTS[lang]}&display=swap` });
    document.head.append(link);
  }
  walk(document.body);
}

let observer = null;
/** Translate the page now and keep translating whatever the app renders later. */
export function startTranslation() {
  lang = currentLang();
  if (lang !== 'en') applyDocument();
  if (observer) return;
  observer = new MutationObserver((records) => {
    if (lang === 'en') return;
    for (const r of records) for (const n of r.addedNodes) walk(n);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

export function setLang(code) {
  if (!LANGUAGES.some((l) => l.code === code)) return;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(code)); } catch { /* storage blocked */ }
  lang = code;
  applyDocument();
}

/** For tests: how many interface strings each language covers. */
export const coverage = () => Object.fromEntries(ORDER.map((c, i) => [c, Object.values(T).filter((row) => row[i]).length]));
