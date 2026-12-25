// Default "Daily Word & Greetings" messages. They are copied into the word_items table the first time the feature
// runs, and from then on Management edit them on the "Daily Word & Greetings" page.
// Placeholders: {name} (first name), {company}, {years}.
// Scripture quotations from the Good News Bible (GNB) © American Bible Society. Well under the 500-verse limit the
// publisher allows without written permission; the notice is shown wherever a verse appears.

export const GNB_NOTICE = 'Scripture quotations from the Good News Bible © American Bible Society.';

// [reference, verse, one-line encouragement]
const DAILY = [
  ['Colossians 3:23', 'Whatever you do, work at it with all your heart, as though you were working for the Lord and not for people.', 'Do every task today as an offering to God. He sees your effort, even when no one else does.'],
  ['Proverbs 16:3', 'Ask the LORD to bless your plans, and you will be successful in carrying them out.', 'Before you start, commit today’s plans to God in a short prayer.'],
  ['Philippians 4:13', 'I have the strength to face all conditions by the power that Christ gives me.', 'Whatever today brings, you will not face it alone.'],
  ['Joshua 1:9', 'Remember that I have commanded you to be determined and confident! Do not be afraid or discouraged, for I, the LORD your God, am with you wherever you go.', 'Walk into today with courage. God goes with you into every meeting and every task.'],
  ['Isaiah 40:31', 'But those who trust in the LORD for help will find their strength renewed. They will rise on wings like eagles; they will run and not get weary; they will walk and not grow weak.', 'Feeling tired? Ask God for fresh strength this morning.'],
  ['Proverbs 3:5–6', 'Trust in the LORD with all your heart. Never rely on what you think you know. Remember the LORD in everything you do, and he will show you the right way.', 'When you are unsure what to do today, pause and ask God to guide you.'],
  ['Lamentations 3:22–23', 'The LORD’s unfailing love and mercy still continue, fresh as the morning, as sure as the sunrise.', 'Yesterday is gone. God’s mercy is new for you this morning.'],
  ['Galatians 6:9', 'So let us not become tired of doing good; for if we do not give up, the time will come when we will reap the harvest.', 'Keep going. Your faithful work is a seed, and the harvest is coming.'],
  ['Proverbs 22:29', 'Show me someone who does a good job, and I will show you someone who is better than most and worthy of the company of kings.', 'Excellence opens doors. Do today’s work so well that it speaks for you.'],
  ['Matthew 5:16', 'In the same way your light must shine before people, so that they will see the good things you do and praise your Father in heaven.', 'Let your attitude and your work point people to God today.'],
  ['1 Corinthians 15:58', 'So then, my dear friends, stand firm and steady. Keep busy always in your work for the Lord, since you know that nothing you do in the Lord’s service is ever without value.', 'Nothing you do for God is wasted. Not one task.'],
  ['Psalm 90:17', 'LORD our God, may your blessings be with us. Give us success in all we do!', 'Let this be your prayer for your work today.'],
  ['Proverbs 12:24', 'Hard work will give you power; being lazy will make you a slave.', 'Diligence builds a future. Give today your best.'],
  ['Romans 12:11', 'Work hard and do not be lazy. Serve the Lord with a heart full of devotion.', 'Bring energy and devotion to everything you do today.'],
  ['Philippians 4:6–7', 'Don’t worry about anything, but in all your prayers ask God for what you need, always asking him with a thankful heart. And God’s peace, which is far beyond human understanding, will keep your hearts and minds safe in union with Christ Jesus.', 'Turn every worry into a prayer today, and let God’s peace guard your heart.'],
  ['1 Peter 5:7', 'Leave all your worries with him, because he cares for you.', 'You do not have to carry it all. Hand it to God.'],
  ['Matthew 6:33', 'Instead, be concerned above everything else with the Kingdom of God and with what he requires of you, and he will provide you with all these other things.', 'Put God first today, and trust Him with the rest.'],
  ['Psalm 23:1', 'The LORD is my shepherd; I have everything I need.', 'Start today from a place of peace: God is your shepherd.'],
  ['Romans 8:28', 'We know that in all things God works for good with those who love him, those whom he has called according to his purpose.', 'Even the hard parts of today can work for your good.'],
  ['Isaiah 41:10', 'Do not be afraid—I am with you! I am your God—let nothing terrify you! I will make you strong and help you; I will protect you and save you.', 'Whatever you are facing, God says: I am with you.'],
  ['Micah 6:8', 'No, the LORD has told us what is good. What he requires of us is this: to do what is just, to show constant love, and to live in humble fellowship with our God.', 'Be fair, be kind and walk humbly with God in everything today.'],
  ['Luke 16:10', 'Whoever is faithful in small matters will be faithful in large ones; whoever is dishonest in small matters will be dishonest in large ones.', 'Be faithful in the small tasks. That is how great things are built.'],
  ['Colossians 3:17', 'Everything you do or say, then, should be done in the name of the Lord Jesus, as you give thanks through him to God the Father.', 'Let your words and actions today honour Jesus.'],
  ['James 1:5', 'But if any of you lack wisdom, you should pray to God, who will give it to you; because God gives generously and graciously to all.', 'Need wisdom for a decision today? Ask God. He gives generously.'],
  ['Psalm 37:5', 'Give yourself to the LORD; trust in him, and he will help you.', 'Give God your day, and trust Him to help you through it.'],
  ['Proverbs 4:23', 'Be careful how you think; your life is shaped by your thoughts.', 'Guard your thoughts today. Choose faith over fear.'],
  ['Ephesians 4:32', 'Instead, be kind and tender-hearted to one another, and forgive one another, as God has forgiven you through Christ.', 'Be the kindest person in your team today.'],
  ['1 Thessalonians 5:16–18', 'Be joyful always, pray at all times, be thankful in all circumstances. This is what God wants from you in your life in union with Christ Jesus.', 'Joy, prayer and thanks: carry all three into today.'],
  ['Psalm 46:1', 'God is our shelter and strength, always ready to help in times of trouble.', 'Whatever comes your way, God is your safe place.'],
  ['Hebrews 13:5', 'Keep your lives free from the love of money, and be satisfied with what you have. For God has said, “I will never leave you; I will never abandon you.”', 'God’s presence is worth more than anything you could earn.'],
  ['Psalm 121:1–2', 'I look to the mountains; where will my help come from? My help will come from the LORD, who made heaven and earth.', 'Your help comes from the One who made everything.'],
  ['Matthew 11:28', 'Come to me, all of you who are tired from carrying heavy loads, and I will give you rest.', 'Weary? Jesus invites you to come to Him and rest.'],
  ['John 14:27', 'Peace is what I leave with you; it is my own peace that I give you. I do not give it as the world does. Do not be worried and upset; do not be afraid.', 'Receive the peace of Jesus as you start this day.'],
  ['Deuteronomy 31:6', 'Be determined and confident. Do not be afraid of them. Your God, the LORD himself, will be with you. He will not fail you or abandon you.', 'God will not fail you. Be bold today.'],
  ['Psalm 32:8', 'The LORD says, “I will teach you the way you should go; I will instruct you and advise you.”', 'Ask God to direct your steps in every task today.'],
  ['Isaiah 26:3', 'You, LORD, give perfect peace to those who keep their purpose firm and put their trust in you.', 'Keep your mind on God, and His peace will keep you.'],
  ['Proverbs 15:1', 'A gentle answer quietens anger, but a harsh one stirs it up.', 'Choose gentle words today, with colleagues and with customers.'],
  ['Galatians 5:22–23', 'But the Spirit produces love, joy, peace, patience, kindness, goodness, faithfulness, humility, and self-control.', 'Let the fruit of the Spirit show in how you work today.'],
  ['2 Timothy 1:7', 'For the Spirit that God has given us does not make us timid; instead, his Spirit fills us with power, love, and self-control.', 'You were made for courage, not fear.'],
  ['Proverbs 27:17', 'People learn from one another, just as iron sharpens iron.', 'Learn from your team today, and help someone else grow.'],
  ['Ecclesiastes 4:9', 'Two are better off than one, because together they can work more effectively.', 'Teamwork is God’s design. Support someone on your team today.'],
  ['1 Corinthians 10:31', 'Well, whatever you do, whether you eat or drink, do it all for God’s glory.', 'Even the ordinary parts of today can bring glory to God.'],
  ['Psalm 37:4', 'Seek your happiness in the LORD, and he will give you your heart’s desire.', 'Find your joy in God first.'],
  ['Romans 15:13', 'May God, the source of hope, fill you with all joy and peace by means of your faith in him, so that your hope will continue to grow by the power of the Holy Spirit.', 'May your hope grow stronger today.'],
  ['Proverbs 16:9', 'You may make your plans, but God directs your actions.', 'Plan well, then let God lead.'],
  ['Matthew 7:7', 'Ask, and you will receive; seek, and you will find; knock, and the door will be opened to you.', 'Keep asking, keep seeking, keep knocking.'],
  ['John 15:5', 'I am the vine, and you are the branches. Those who remain in me, and I in them, will bear much fruit; for you can do nothing without me.', 'Stay connected to Jesus, and your work will bear fruit.'],
  ['Psalm 34:8', 'Find out for yourself how good the LORD is. Happy are those who find safety with him.', 'Look out for God’s goodness in your day today.'],
  ['Isaiah 43:19', 'Watch for the new thing I am going to do. It is happening already—you can see it now!', 'Expect God to do something new in your life.'],
  ['Hebrews 11:6', 'No one can please God without faith, for whoever comes to God must have faith that God exists and rewards those who seek him.', 'Seek God with faith today. He rewards those who do.'],
  ['James 1:22', 'Do not deceive yourselves by just listening to his word; instead, put it into practice.', 'Choose one thing from God’s word and live it out today.'],
  ['Proverbs 21:5', 'Plan carefully and you will have plenty; if you act too quickly, you will never have enough.', 'Take a few minutes to plan your day well.'],
  ['Mark 11:24', 'For this reason I tell you: When you pray and ask for something, believe that you have received it, and you will be given whatever you ask for.', 'Pray with faith today, and expect God to answer.'],
  ['Psalm 118:24', 'This is the day of the LORD’s victory; let us be happy, let us celebrate!', 'Today is a gift from God. Enjoy it and give your best.'],
  ['Proverbs 10:4', 'Being lazy will make you poor, but hard work will make you rich.', 'Your effort today is building your tomorrow.'],
  ['Psalm 19:14', 'May my words and my thoughts be acceptable to you, O LORD, my refuge and my redeemer!', 'Make this your prayer before every conversation today.'],
  ['2 Corinthians 9:8', 'And God is able to give you more than you need, so that you will always have all you need for yourselves and more than enough for every good cause.', 'God is able to supply everything you need.'],
  ['Psalm 145:18', 'He is near to those who call to him, who call to him with sincerity.', 'God is only a prayer away.'],
];

const W = (title, body) => ({ title, body });

export const DEFAULTS = {
  daily: DAILY.map(([ref, verse, note]) => ({ ref, verse, title: 'Word for today ✨', body: note })),

  monday: [
    { ref: 'Proverbs 16:3', verse: 'Ask the LORD to bless your plans, and you will be successful in carrying them out.', ...W('Happy new week, {name}! 🙏', 'A brand-new week, full of new mercies and new opportunities. Before the work begins, commit this week into God’s hands.\n\nPrayer: “Lord, I give You this week. Guide my steps, bless the work of my hands, and help me to do everything with excellence and a good heart. Amen.”\n\nGo and have a fruitful week. We are proud to work with you.') },
    { ref: 'Lamentations 3:22–23', verse: 'The LORD’s unfailing love and mercy still continue, fresh as the morning, as sure as the sunrise.', ...W('A new week, new mercies, {name} ☀️', 'Whatever last week looked like, God’s mercy is fresh for you this morning. Leave the past behind and step into this week with faith.\n\nPrayer: “Father, thank You for a new beginning. Give me strength, wisdom and joy this week. Let my work bring glory to Your name. Amen.”\n\nHave a blessed and productive week!') },
    { ref: 'Psalm 90:17', verse: 'LORD our God, may your blessings be with us. Give us success in all we do!', ...W('Good morning and happy new week, {name}! 💪', 'This week, may every task you touch be blessed, every door you knock on be opened, and every plan you make be guided by God.\n\nPrayer: “Lord, let Your favour rest on me and on {company} this week. Give us success in all we do. Amen.”\n\nLet’s make this week count, together.') },
    { ref: 'Joshua 1:9', verse: 'Remember that I have commanded you to be determined and confident! Do not be afraid or discouraged, for I, the LORD your God, am with you wherever you go.', ...W('Be strong this week, {name}! 🦅', 'A new week can feel heavy, but you do not walk into it alone. God is with you in every meeting, every deadline and every decision.\n\nPrayer: “Lord, fill me with courage and confidence this week. Where I am weak, be my strength. Amen.”\n\nGo in faith. You have got this, with God.') },
  ],

  wednesday: [
    { ref: 'Matthew 6:6', verse: 'But when you pray, go to your room, close the door, and pray to your Father, who is unseen. And your Father, who sees what you do in private, will reward you.', ...W('Midweek reminder: your prayer life 🙏', 'Good morning, {name}! We are halfway through the week. Take a quiet moment today, just you and God. Thank Him for what He has done so far, and bring Him what lies ahead.\n\nA busy week is a reason to pray more, not less. Your strength for work comes from your time with God.') },
    { ref: 'Isaiah 58:6', verse: 'The kind of fasting I want is this: Remove the chains of oppression and the yoke of injustice, and let the oppressed go free.', ...W('Midweek: prayer and fasting 🕊️', 'Good morning, {name}! Fasting is not just going without food. It is making room for God: quieting the noise, humbling our hearts and seeking Him with our whole heart.\n\nIf you are led to fast this week, even a short fast, pair it with prayer and kindness to others. And if you are fasting already, may God strengthen you and answer your prayers.') },
    { ref: 'Jeremiah 33:3', verse: 'Call to me, and I will answer you; I will tell you wonderful and marvellous things that you know nothing about.', ...W('Wednesday: call on God 📞', 'Good morning, {name}! God says: call to Me, and I will answer you. Whatever you are carrying this week, at work, at home or in your heart, bring it to Him in prayer today.\n\nTry this: set a 5-minute prayer break today. Thank God, pray for your family, pray for your work, and pray for someone on your team.') },
    { ref: 'Luke 18:1', verse: 'Then Jesus told his disciples a parable to teach them that they should always pray and never become discouraged.', ...W('Keep praying, don’t give up 💛', 'Good morning, {name}! Jesus taught us to pray always and never lose heart. Maybe you have been praying about something for a long time. Do not stop. God has heard you.\n\nHalfway through the week, renew your prayer life: morning thanks, midday strength, evening rest in Him.') },
  ],

  friday: [
    { ref: 'Psalm 103:2', verse: 'Praise the LORD, my soul, and do not forget how kind he is.', ...W('Thank God it’s Friday, {name}! 🙌', 'Well done for this week! Take a moment to thank God for His strength, His protection and every good thing He did for you this week.\n\nRest well this weekend, spend time with your loved ones, stay safe, and prepare your heart to worship on Sunday. Happy weekend!') },
    { ref: 'Matthew 11:28', verse: 'Come to me, all of you who are tired from carrying heavy loads, and I will give you rest.', ...W('Happy weekend, {name}! 😊', 'You worked hard this week, and we appreciate you. Now rest. Real rest is a gift from God, not a waste of time.\n\nEnjoy your weekend, look after yourself, and we will see you refreshed on Monday. God bless you!') },
    { ref: 'Numbers 6:24–26', verse: 'May the LORD bless you and take care of you; may the LORD be kind and gracious to you; may the LORD look on you with favour and give you peace.', ...W('A weekend blessing for you, {name} 🌙', 'The week is done. Thank you for everything you gave to {company} this week.\n\nMay your weekend be peaceful, your home be full of joy, and your journeys be safe. See you on Monday!') },
  ],

  saturday: [
    { ref: 'Psalm 122:1', verse: 'I was glad when they said to me, “Let us go to the LORD’s house.”', ...W('Tomorrow is Sunday, the Lord’s Day ⛪', 'Good evening, {name}! Sunday is the Lord’s Day: a day to worship God, rest in Him and grow with His people.\n\nPrepare tonight for God’s house tomorrow:\n• Sleep early so you can arrive on time, rested and ready.\n• Lay out decent, modest clothes tonight.\n• Put your phone on silent during the service.\n• Listen attentively and take a note of the message.\n• Worship with your whole heart.\n• Give cheerfully, as God has blessed you.\n• Greet others warmly, especially newcomers.\n\nHave a blessed Sunday!') },
    { ref: 'Hebrews 10:25', verse: 'Let us not give up the habit of meeting together, as some are doing. Instead, let us encourage one another all the more, since you see that the Day of the Lord is coming nearer.', ...W('See you in God’s house tomorrow? 🙏', 'Good evening, {name}! Tomorrow is Sunday. Gathering with other believers keeps our faith strong, so let’s not give up meeting together.\n\nA few reminders for church:\n• Go with a prepared heart: pray tonight before you sleep.\n• Arrive early and sit where you can focus.\n• Respect God’s house: dress decently and keep your phone away.\n• Take the message home and live it during the week.\n\nGod bless your Sunday.') },
    { ref: 'Psalm 100:4', verse: 'Enter the Temple gates with thanksgiving; go into its courts with praise. Give thanks to him and praise him.', ...W('Getting ready for Sunday ✨', 'Good evening, {name}! Tomorrow we enter God’s house with thanksgiving. Think tonight about three things God did for you this week, and take that thanksgiving with you to church.\n\nIn God’s house: be early, be reverent, be attentive, and be a blessing to someone. May tomorrow’s service refresh your spirit.') },
  ],

  sunday: [
    { ref: 'Psalm 118:24', verse: 'This is the day of the LORD’s victory; let us be happy, let us celebrate!', ...W('Happy Sunday, {name}! ⛪', 'Today is the Lord’s Day! Go to God’s house with joy, worship Him with your whole heart, and receive His word for the week ahead.\n\nHave a blessed and restful Sunday.') },
    { ref: 'Psalm 95:6', verse: 'Come, let us bow down and worship him; let us kneel before the LORD, our Maker!', ...W('Good morning, it’s the Lord’s Day 🙏', 'Happy Sunday, {name}! Today, worship the One who made you and carried you through this week.\n\nMay the message you hear today strengthen you, and may God’s presence fill your home.') },
    { ref: 'Psalm 27:4', verse: 'I have asked the LORD for one thing; one thing only do I want: to live in the LORD’s house all my life, to marvel there at his goodness, and to ask for his guidance.', ...W('Happy Sunday, {name}! 💛', 'Enjoy God’s presence today. Worship freely, listen carefully, and let His goodness fill your heart.\n\nRest well. A new week is coming, and God is already there.') },
  ],

  christmas: [{ ref: 'Luke 2:11', verse: 'This very day in David’s town your Saviour was born—Christ the Lord!', ...W('Merry Christmas, {name}! 🎄', 'Today we celebrate the greatest gift ever given: Jesus, our Saviour. God came close to us because He loves us.\n\nFrom all of us at {company}: may the peace, joy and love of Christ fill your heart and your home. Thank you for being part of our family. Merry Christmas!') }],
  newyear_eve: [{ ref: 'Psalm 126:3', verse: 'Indeed he did great things for us; how happy we were!', ...W('Crossover night: thank God for this year, {name} 🙏', 'As this year ends, look back and count your blessings. Every day you lived, every challenge you passed and every door that opened was God’s faithfulness.\n\nTonight, cross over with thanksgiving and prayer. Thank you for everything you gave to {company} this year. See you in the new year!') }],
  newyear: [{ ref: 'Jeremiah 29:11', verse: 'I alone know the plans I have for you, plans to bring you prosperity and not disaster, plans to bring about the future you hope for.', ...W('Happy New Year, {name}! 🎆', 'Welcome to a brand-new year! God has good plans for you this year: plans for a future and a hope.\n\nMay this year bring you good health, open doors, peace in your home and success in your work. We are excited to grow with you at {company}. Happy New Year!') }],
  good_friday: [{ ref: 'John 3:16', verse: 'For God loved the world so much that he gave his only Son, so that everyone who believes in him may not die but have eternal life.', ...W('Good Friday: remembering His love ✝️', 'Today we remember that Jesus gave His life for us on the cross. There is no greater love.\n\nTake a quiet moment today, {name}, to thank Him for what He did for you.') }],
  easter: [{ ref: 'Matthew 28:6', verse: 'He is not here; he has been raised, just as he said.', ...W('Happy Easter, {name}! He is risen! 🌅', 'The tomb is empty! Because Jesus lives, we have hope, new life and victory.\n\nFrom all of us at {company}: may the power of the resurrection bring new life to every area of your life. Happy Easter!') }],
  workers_day: [{ ref: 'Colossians 3:23', verse: 'Whatever you do, work at it with all your heart, as though you were working for the Lord and not for people.', ...W('Happy Workers’ Day, {name}! 👏', 'Today we celebrate you and the work of your hands. Thank you for your dedication, your effort and your good heart at {company}.\n\nMay God reward your labour and bless the work of your hands. Enjoy your day!') }],
  independence: [{ ref: 'Psalm 33:12', verse: 'Happy is the nation whose God is the LORD; happy are the people he has chosen for his own!', ...W('Happy Independence Day, {name}! 🇳🇬', 'Today we celebrate our nation and pray for Nigeria: for peace, for good leaders, and for prosperity for every family.\n\nGod bless Nigeria, and God bless you.') }],

  birthday: [
    { ref: 'Numbers 6:24–26', verse: 'May the LORD bless you and take care of you; may the LORD be kind and gracious to you; may the LORD look on you with favour and give you peace.', ...W('Happy birthday, {name}! 🎂', 'Today we celebrate you! God knew you before you were born, and He made you on purpose, for a purpose.\n\nThank you for everything you bring to {company}. May this new year of your life overflow with God’s favour, good health, peace, joy and open doors.\n\nEnjoy your special day. You are loved and appreciated!') },
    { ref: 'Jeremiah 29:11', verse: 'I alone know the plans I have for you, plans to bring you prosperity and not disaster, plans to bring about the future you hope for.', ...W('Happy birthday, {name}! 🎉', 'Another year, another testimony of God’s goodness! As you step into your new age, may every good plan God has for you come to pass.\n\nWe thank God for your life and for having you in the {company} family. Have a beautiful, blessed birthday!') },
    { ref: 'Psalm 139:14', verse: 'I praise you because you are to be feared; all you do is strange and wonderful. I know it with all my heart.', ...W('It’s your day, {name}! 🎈', 'You are wonderfully made, and today the whole {company} family celebrates you.\n\nMay this year bring you closer to God, stronger in health, richer in joy, and greater in all you do. Happy birthday!') },
  ],

  // Milestones after joining. m1w = one week, m1 … m11 = months; anniversary = every full year.
  m1w: [{ ref: 'Isaiah 43:19', verse: 'Watch for the new thing I am going to do. It is happening already—you can see it now!', ...W('One week with us, {name}! 🎉', 'Can you believe it? You have completed your first week at {company}! Thank you for the energy and heart you have brought already.\n\nThis is just the beginning. Keep learning, keep asking questions and keep giving your best. We are glad you are here!') }],
  m1: [{ ref: 'Zechariah 4:10', verse: 'They are disappointed because so little progress is being made. But they will see Zerubbabel continuing to build the Temple, and they will be glad.', ...W('Happy one month at {company}, {name}! 🌱', 'One month done! Every great journey starts with small, faithful steps, and you have taken many already.\n\nThank you for your hard work this first month. We believe in you and we are excited for what is ahead.') }],
  m2: [{ ref: 'Galatians 6:9', verse: 'So let us not become tired of doing good; for if we do not give up, the time will come when we will reap the harvest.', ...W('Two months strong, {name}! 💪', 'Two months with {company}! You are finding your rhythm and making your mark. Keep going, your faithfulness is building something great.') }],
  m3: [{ ref: 'Proverbs 22:29', verse: 'Show me someone who does a good job, and I will show you someone who is better than most and worthy of the company of kings.', ...W('Happy three months, {name}! 🎊', 'Three months with the {company} family! Thank you for your dedication, your growth and the value you add every day.\n\nYou are an important part of this team. Here is to many more months of growing together!') }],
  m4: [{ ref: 'Philippians 1:6', verse: 'And so I am sure that God, who began this good work in you, will carry it on until it is finished on the Day of Christ Jesus.', ...W('Four months with us, {name}! ✨', 'Four months at {company}! God who began this good work in you will carry it on. Thank you for showing up and giving your best.') }],
  m5: [{ ref: '1 Corinthians 15:58', verse: 'So then, my dear friends, stand firm and steady. Keep busy always in your work for the Lord, since you know that nothing you do in the Lord’s service is ever without value.', ...W('Happy five months, {name}! 🙌', 'Five months of hard work, learning and growth at {company}. Nothing you have done has been wasted. We see it, and we appreciate you.') }],
  m6: [{ ref: 'Psalm 90:17', verse: 'LORD our God, may your blessings be with us. Give us success in all we do!', ...W('Half a year at {company}, {name}! 🏅', 'Six months! Half a year of being part of the {company} family. Thank you for your commitment, your ideas and your good heart.\n\nMay the next six months be even greater. We are proud of you!') }],
  m7: [{ ref: 'Isaiah 40:31', verse: 'But those who trust in the LORD for help will find their strength renewed. They will rise on wings like eagles; they will run and not get weary; they will walk and not grow weak.', ...W('Seven months with us, {name}! 🦅', 'Seven months at {company}! May God keep renewing your strength as you keep soaring higher. Thank you for all you do.') }],
  m8: [{ ref: 'Proverbs 16:3', verse: 'Ask the LORD to bless your plans, and you will be successful in carrying them out.', ...W('Happy eight months, {name}! 🌟', 'Eight months with the {company} family! Thank you for your faithfulness. Keep committing your work to God, and watch Him bless it.') }],
  m9: [{ ref: 'Luke 16:10', verse: 'Whoever is faithful in small matters will be faithful in large ones; whoever is dishonest in small matters will be dishonest in large ones.', ...W('Nine months strong, {name}! 💛', 'Nine months at {company}! Your faithfulness in the everyday tasks is noticed and appreciated. Bigger things are coming.') }],
  m10: [{ ref: 'Romans 12:11', verse: 'Work hard and do not be lazy. Serve the Lord with a heart full of devotion.', ...W('Ten months with us, {name}! 🔥', 'Ten months of devotion and hard work at {company}. Thank you for bringing your best, month after month.') }],
  m11: [{ ref: 'Psalm 126:3', verse: 'Indeed he did great things for us; how happy we were!', ...W('Eleven months, almost a year, {name}! 🎉', 'Eleven months at {company}, and your one-year celebration is just around the corner! Thank you for an amazing journey so far. God has done great things.') }],
  anniversary: [
    { ref: 'Psalm 126:3', verse: 'Indeed he did great things for us; how happy we were!', ...W('Happy {years}-year work anniversary, {name}! 🏆', 'Today marks {years} year(s) with {company}! Thank you for your loyalty, your hard work and your heart. You have helped build this family.\n\nWe thank God for you, and we pray for many more years of growth, favour and success together.') },
    { ref: 'Philippians 1:3', verse: 'I thank my God for you every time I think of you.', ...W('{years} year(s) together, {name}! 🎉', 'Happy work anniversary! We thank God for you every time we think of all you have given to {company}.\n\nMay the coming year bring you even greater things. Thank you for being part of the journey!') },
  ],
};

export const KINDS = {
  daily: 'Word for today (Tuesday, Thursday and Friday mornings)',
  monday: 'Monday morning: new week',
  wednesday: 'Wednesday morning: prayer and fasting',
  friday: 'Friday evening: weekend',
  saturday: 'Saturday evening: Sunday reminder',
  sunday: 'Sunday morning',
  christmas: 'Christmas Day', newyear_eve: 'New Year’s Eve (crossover)', newyear: 'New Year’s Day', good_friday: 'Good Friday', easter: 'Easter Sunday',
  workers_day: 'Workers’ Day (1 May)', independence: 'Independence Day (1 October)',
  birthday: 'Birthday', m1w: 'One week at the company', m1: '1 month', m2: '2 months', m3: '3 months', m4: '4 months', m5: '5 months', m6: '6 months',
  m7: '7 months', m8: '8 months', m9: '9 months', m10: '10 months', m11: '11 months', anniversary: 'Every full year at the company',
};
