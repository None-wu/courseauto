  /* ==================== 字体加密解密(Canvas 字形比对 v2) ====================
   * v1.7.0 重写:拿到用户真实加密字体(cxsecret-font.ttf)后离线验证确认——
   *   1) 加密字体基于【黑体】,早期改成 serif(宋体)是错的,实测 simhei 误差约为 simsun 的一半;
   *   2) 36px 位图比对几乎全错(17/39),96px + 一级字库(3755字) + 黑体可达 36/39(92%);
   *   3) 老候选字表(499字)缺"援/犯/臭/氢/氧/硫/察"等安全化学字,是长期解不出的主因。
   * 策略:两阶段比对——32px 粗筛 Top60 + 96px 黑体精排,候选字库渲染一次全局共享。
   * 形近字(铁/跌、氧/氨)无法百分百区分,标记低置信度,让 AI 靠上下文纠正。
   */
  const FONT_NAME = 'cxfontdec';

  // GB2312 一级字库(3755 个最常用汉字)+ 原专业字表。离线实测覆盖这套题全部正确字。
    const GB2312_L1 =
    '啊阿埃挨哎唉哀皑癌蔼矮艾碍爱隘鞍氨安俺按暗岸胺案肮昂盎凹敖熬翱袄傲奥懊澳芭捌扒叭吧笆八疤巴拔跋靶把耙坝霸罢爸白柏百摆佰败拜稗斑班搬扳般颁板版扮拌伴瓣半办绊邦帮梆' +
    '榜膀绑棒磅蚌镑傍谤苞胞包褒剥薄雹保堡饱宝抱报暴豹鲍爆杯碑悲卑北辈背贝钡倍狈备惫焙被奔苯本笨崩绷甭泵蹦迸逼鼻比鄙笔彼碧蓖蔽毕毙毖币庇痹闭敝弊必辟壁臂避陛鞭边编贬扁' +
    '便变卞辨辩辫遍标彪膘表鳖憋别瘪彬斌濒滨宾摈兵冰柄丙秉饼炳病并玻菠播拨钵波博勃搏铂箔伯帛舶脖膊渤泊驳捕卜哺补埠不布步簿部怖擦猜裁材才财睬踩采彩菜蔡餐参蚕残惭惨灿苍' +
    '舱仓沧藏操糙槽曹草厕策侧册测层蹭插叉茬茶查碴搽察岔差诧拆柴豺搀掺蝉馋谗缠铲产阐颤昌猖场尝常长偿肠厂敞畅唱倡超抄钞朝嘲潮巢吵炒车扯撤掣彻澈郴臣辰尘晨忱沉陈趁衬撑称' +
    '城橙成呈乘程惩澄诚承逞骋秤吃痴持匙池迟弛驰耻齿侈尺赤翅斥炽充冲虫崇宠抽酬畴踌稠愁筹仇绸瞅丑臭初出橱厨躇锄雏滁除楚础储矗搐触处揣川穿椽传船喘串疮窗幢床闯创吹炊捶锤' +
    '垂春椿醇唇淳纯蠢戳绰疵茨磁雌辞慈瓷词此刺赐次聪葱囱匆从丛凑粗醋簇促蹿篡窜摧崔催脆瘁粹淬翠村存寸磋撮搓措挫错搭达答瘩打大呆歹傣戴带殆代贷袋待逮怠耽担丹单郸掸胆旦氮' +
    '但惮淡诞弹蛋当挡党荡档刀捣蹈倒岛祷导到稻悼道盗德得的蹬灯登等瞪凳邓堤低滴迪敌笛狄涤翟嫡抵底地蒂第帝弟递缔颠掂滇碘点典靛垫电佃甸店惦奠淀殿碉叼雕凋刁掉吊钓调跌爹碟' +
    '蝶迭谍叠丁盯叮钉顶鼎锭定订丢东冬董懂动栋侗恫冻洞兜抖斗陡豆逗痘都督毒犊独读堵睹赌杜镀肚度渡妒端短锻段断缎堆兑队对墩吨蹲敦顿囤钝盾遁掇哆多夺垛躲朵跺舵剁惰堕蛾峨鹅' +
    '俄额讹娥恶厄扼遏鄂饿恩而儿耳尔饵洱二贰发罚筏伐乏阀法珐藩帆番翻樊矾钒繁凡烦反返范贩犯饭泛坊芳方肪房防妨仿访纺放菲非啡飞肥匪诽吠肺废沸费芬酚吩氛分纷坟焚汾粉奋份忿' +
    '愤粪丰封枫蜂峰锋风疯烽逢冯缝讽奉凤佛否夫敷肤孵扶拂辐幅氟符伏俘服浮涪福袱弗甫抚辅俯釜斧脯腑府腐赴副覆赋复傅付阜父腹负富讣附妇缚咐噶嘎该改概钙盖溉干甘杆柑竿肝赶感' +
    '秆敢赣冈刚钢缸肛纲岗港杠篙皋高膏羔糕搞镐稿告哥歌搁戈鸽胳疙割革葛格蛤阁隔铬个各给根跟耕更庚羹埂耿梗工攻功恭龚供躬公宫弓巩汞拱贡共钩勾沟苟狗垢构购够辜菇咕箍估沽孤' +
    '姑鼓古蛊骨谷股故顾固雇刮瓜剐寡挂褂乖拐怪棺关官冠观管馆罐惯灌贯光广逛瑰规圭硅归龟闺轨鬼诡癸桂柜跪贵刽辊滚棍锅郭国果裹过哈骸孩海氦亥害骇酣憨邯韩含涵寒函喊罕翰撼捍' +
    '旱憾悍焊汗汉夯杭航壕嚎豪毫郝好耗号浩呵喝荷菏核禾和何合盒貉阂河涸赫褐鹤贺嘿黑痕很狠恨哼亨横衡恒轰哄烘虹鸿洪宏弘红喉侯猴吼厚候后呼乎忽瑚壶葫胡蝴狐糊湖弧虎唬护互沪' +
    '户花哗华猾滑画划化话槐徊怀淮坏欢环桓还缓换患唤痪豢焕涣宦幻荒慌黄磺蝗簧皇凰惶煌晃幌恍谎灰挥辉徽恢蛔回毁悔慧卉惠晦贿秽会烩汇讳诲绘荤昏婚魂浑混豁活伙火获或惑霍货祸' +
    '击圾基机畸稽积箕肌饥迹激讥鸡姬绩缉吉极棘辑籍集及急疾汲即嫉级挤几脊己蓟技冀季伎祭剂悸济寄寂计记既忌际妓继纪嘉枷夹佳家加荚颊贾甲钾假稼价架驾嫁歼监坚尖笺间煎兼肩艰' +
    '奸缄茧检柬碱硷拣捡简俭剪减荐槛鉴践贱见键箭件健舰剑饯渐溅涧建僵姜将浆江疆蒋桨奖讲匠酱降蕉椒礁焦胶交郊浇骄娇嚼搅铰矫侥脚狡角饺缴绞剿教酵轿较叫窖揭接皆秸街阶截劫节' +
    '桔杰捷睫竭洁结解姐戒藉芥界借介疥诫届巾筋斤金今津襟紧锦仅谨进靳晋禁近烬浸尽劲荆兢茎睛晶鲸京惊精粳经井警景颈静境敬镜径痉靖竟竞净炯窘揪究纠玖韭久灸九酒厩救旧臼舅咎' +
    '就疚鞠拘狙疽居驹菊局咀矩举沮聚拒据巨具距踞锯俱句惧炬剧捐鹃娟倦眷卷绢撅攫抉掘倔爵觉决诀绝均菌钧军君峻俊竣浚郡骏喀咖卡咯开揩楷凯慨刊堪勘坎砍看康慷糠扛抗亢炕考拷烤' +
    '靠坷苛柯棵磕颗科壳咳可渴克刻客课肯啃垦恳坑吭空恐孔控抠口扣寇枯哭窟苦酷库裤夸垮挎跨胯块筷侩快宽款匡筐狂框矿眶旷况亏盔岿窥葵奎魁傀馈愧溃坤昆捆困括扩廓阔垃拉喇蜡腊' +
    '辣啦莱来赖蓝婪栏拦篮阑兰澜谰揽览懒缆烂滥琅榔狼廊郎朗浪捞劳牢老佬姥酪烙涝勒乐雷镭蕾磊累儡垒擂肋类泪棱楞冷厘梨犁黎篱狸离漓理李里鲤礼莉荔吏栗丽厉励砾历利傈例俐痢立' +
    '粒沥隶力璃哩俩联莲连镰廉怜涟帘敛脸链恋炼练粮凉梁粱良两辆量晾亮谅撩聊僚疗燎寥辽潦了撂镣廖料列裂烈劣猎琳林磷霖临邻鳞淋凛赁吝拎玲菱零龄铃伶羚凌灵陵岭领另令溜琉榴硫' +
    '馏留刘瘤流柳六龙聋咙笼窿隆垄拢陇楼娄搂篓漏陋芦卢颅庐炉掳卤虏鲁麓碌露路赂鹿潞禄录陆戮驴吕铝侣旅履屡缕虑氯律率滤绿峦挛孪滦卵乱掠略抡轮伦仑沦纶论萝螺罗逻锣箩骡裸落' +
    '洛骆络妈麻玛码蚂马骂嘛吗埋买麦卖迈脉瞒馒蛮满蔓曼慢漫谩芒茫盲氓忙莽猫茅锚毛矛铆卯茂冒帽貌贸么玫枚梅酶霉煤没眉媒镁每美昧寐妹媚门闷们萌蒙檬盟锰猛梦孟眯醚靡糜迷谜弥' +
    '米秘觅泌蜜密幂棉眠绵冕免勉娩缅面苗描瞄藐秒渺庙妙蔑灭民抿皿敏悯闽明螟鸣铭名命谬摸摹蘑模膜磨摩魔抹末莫墨默沫漠寞陌谋牟某拇牡亩姆母墓暮幕募慕木目睦牧穆拿哪呐钠那娜' +
    '纳氖乃奶耐奈南男难囊挠脑恼闹淖呢馁内嫩能妮霓倪泥尼拟你匿腻逆溺蔫拈年碾撵捻念娘酿鸟尿捏聂孽啮镊镍涅您柠狞凝宁拧泞牛扭钮纽脓浓农弄奴努怒女暖虐疟挪懦糯诺哦欧鸥殴藕' +
    '呕偶沤啪趴爬帕怕琶拍排牌徘湃派攀潘盘磐盼畔判叛乓庞旁耪胖抛咆刨炮袍跑泡呸胚培裴赔陪配佩沛喷盆砰抨烹澎彭蓬棚硼篷膨朋鹏捧碰坯砒霹批披劈琵毗啤脾疲皮匹痞僻屁譬篇偏片' +
    '骗飘漂瓢票撇瞥拼频贫品聘乒坪苹萍平凭瓶评屏坡泼颇婆破魄迫粕剖扑铺仆莆葡菩蒲埔朴圃普浦谱曝瀑期欺栖戚妻七凄漆柒沏其棋奇歧畦崎脐齐旗祈祁骑起岂乞企启契砌器气迄弃汽泣' +
    '讫掐恰洽牵扦钎铅千迁签仟谦乾黔钱钳前潜遣浅谴堑嵌欠歉枪呛腔羌墙蔷强抢橇锹敲悄桥瞧乔侨巧鞘撬翘峭俏窍切茄且怯窃钦侵亲秦琴勤芹擒禽寝沁青轻氢倾卿清擎晴氰情顷请庆琼穷' +
    '秋丘邱球求囚酋泅趋区蛆曲躯屈驱渠取娶龋趣去圈颧权醛泉全痊拳犬券劝缺炔瘸却鹊榷确雀裙群然燃冉染瓤壤攘嚷让饶扰绕惹热壬仁人忍韧任认刃妊纫扔仍日戎茸蓉荣融熔溶容绒冗揉' +
    '柔肉茹蠕儒孺如辱乳汝入褥软阮蕊瑞锐闰润若弱撒洒萨腮鳃塞赛三叁伞散桑嗓丧搔骚扫嫂瑟色涩森僧莎砂杀刹沙纱傻啥煞筛晒珊苫杉山删煽衫闪陕擅赡膳善汕扇缮墒伤商赏晌上尚裳梢' +
    '捎稍烧芍勺韶少哨邵绍奢赊蛇舌舍赦摄射慑涉社设砷申呻伸身深娠绅神沈审婶甚肾慎渗声生甥牲升绳省盛剩胜圣师失狮施湿诗尸虱十石拾时什食蚀实识史矢使屎驶始式示士世柿事拭誓' +
    '逝势是嗜噬适仕侍释饰氏市恃室视试收手首守寿授售受瘦兽蔬枢梳殊抒输叔舒淑疏书赎孰熟薯暑曙署蜀黍鼠属术述树束戍竖墅庶数漱恕刷耍摔衰甩帅栓拴霜双爽谁水睡税吮瞬顺舜说硕' +
    '朔烁斯撕嘶思私司丝死肆寺嗣四伺似饲巳松耸怂颂送宋讼诵搜艘擞嗽苏酥俗素速粟僳塑溯宿诉肃酸蒜算虽隋随绥髓碎岁穗遂隧祟孙损笋蓑梭唆缩琐索锁所塌他它她塔獭挞蹋踏胎苔抬台' +
    '泰酞太态汰坍摊贪瘫滩坛檀痰潭谭谈坦毯袒碳探叹炭汤塘搪堂棠膛唐糖倘躺淌趟烫掏涛滔绦萄桃逃淘陶讨套特藤腾疼誊梯剔踢锑提题蹄啼体替嚏惕涕剃屉天添填田甜恬舔腆挑条迢眺跳' +
    '贴铁帖厅听烃汀廷停亭庭挺艇通桐酮瞳同铜彤童桶捅筒统痛偷投头透凸秃突图徒途涂屠土吐兔湍团推颓腿蜕褪退吞屯臀拖托脱鸵陀驮驼椭妥拓唾挖哇蛙洼娃瓦袜歪外豌弯湾玩顽丸烷完' +
    '碗挽晚皖惋宛婉万腕汪王亡枉网往旺望忘妄威巍微危韦违桅围唯惟为潍维苇萎委伟伪尾纬未蔚味畏胃喂魏位渭谓尉慰卫瘟温蚊文闻纹吻稳紊问嗡翁瓮挝蜗涡窝我斡卧握沃巫呜钨乌污诬' +
    '屋无芜梧吾吴毋武五捂午舞伍侮坞戊雾晤物勿务悟误昔熙析西硒矽晰嘻吸锡牺稀息希悉膝夕惜熄烯溪汐犀檄袭席习媳喜铣洗系隙戏细瞎虾匣霞辖暇峡侠狭下厦夏吓掀锨先仙鲜纤咸贤衔' +
    '舷闲涎弦嫌显险现献县腺馅羡宪陷限线相厢镶香箱襄湘乡翔祥详想响享项巷橡像向象萧硝霄削哮嚣销消宵淆晓小孝校肖啸笑效楔些歇蝎鞋协挟携邪斜胁谐写械卸蟹懈泄泻谢屑薪芯锌欣' +
    '辛新忻心信衅星腥猩惺兴刑型形邢行醒幸杏性姓兄凶胸匈汹雄熊休修羞朽嗅锈秀袖绣墟戌需虚嘘须徐许蓄酗叙旭序畜恤絮婿绪续轩喧宣悬旋玄选癣眩绚靴薛学穴雪血勋熏循旬询寻驯巡' +
    '殉汛训讯逊迅压押鸦鸭呀丫芽牙蚜崖衙涯雅哑亚讶焉咽阉烟淹盐严研蜒岩延言颜阎炎沿奄掩眼衍演艳堰燕厌砚雁唁彦焰宴谚验殃央鸯秧杨扬佯疡羊洋阳氧仰痒养样漾邀腰妖瑶摇尧遥窑' +
    '谣姚咬舀药要耀椰噎耶爷野冶也页掖业叶曳腋夜液一壹医揖铱依伊衣颐夷遗移仪胰疑沂宜姨彝椅蚁倚已乙矣以艺抑易邑屹亿役臆逸肄疫亦裔意毅忆义益溢诣议谊译异翼翌绎茵荫因殷音' +
    '阴姻吟银淫寅饮尹引隐印英樱婴鹰应缨莹萤营荧蝇迎赢盈影颖硬映哟拥佣臃痈庸雍踊蛹咏泳涌永恿勇用幽优悠忧尤由邮铀犹油游酉有友右佑釉诱又幼迂淤于盂榆虞愚舆余俞逾鱼愉渝渔' +
    '隅予娱雨与屿禹宇语羽玉域芋郁吁遇喻峪御愈欲狱育誉浴寓裕预豫驭鸳渊冤元垣袁原援辕园员圆猿源缘远苑愿怨院曰约越跃钥岳粤月悦阅耘云郧匀陨允运蕴酝晕韵孕匝砸杂栽哉灾宰载' +
    '再在咱攒暂赞赃脏葬遭糟凿藻枣早澡蚤躁噪造皂灶燥责择则泽贼怎增憎曾赠扎喳渣札轧铡闸眨栅榨咋乍炸诈摘斋宅窄债寨瞻毡詹粘沾盏斩辗崭展蘸栈占战站湛绽樟章彰漳张掌涨杖丈帐' +
    '账仗胀瘴障招昭找沼赵照罩兆肇召遮折哲蛰辙者锗蔗这浙珍斟真甄砧臻贞针侦枕疹诊震振镇阵蒸挣睁征狰争怔整拯正政帧症郑证芝枝支吱蜘知肢脂汁之织职直植殖执值侄址指止趾只旨' +
    '纸志挚掷至致置帜峙制智秩稚质炙痔滞治窒中盅忠钟衷终种肿重仲众舟周州洲诌粥轴肘帚咒皱宙昼骤珠株蛛朱猪诸诛逐竹烛煮拄瞩嘱主著柱助蛀贮铸筑住注祝驻抓爪拽专砖转撰赚篆桩' +
    '庄装妆撞壮状椎锥追赘坠缀谆准捉拙卓桌琢茁酌啄着灼浊兹咨资姿滋淄孜紫仔籽滓子自渍字鬃棕踪宗综总纵邹走奏揍租足卒族祖诅阻组钻纂嘴醉最罪尊遵昨左佐柞做作坐座';

  const COMMON_CHARS =
    '熵焓玻兹曼卡诺循环绝热力温压容热传导辐射温度熵增原理定律过程状态系统孤立自发可逆不可逆微观宏观统计概率' +
    '分予原离电子质子中子原子核素同位元素化合解液浓度摩尔阿伏伽德罗常数焦耳焦耳热功内能做功转化守恒能量' +
    '真空介质容感阻电压流频率周期波振相位谐阻尼折射反射干涉衍射偏振散射光速电磁场磁感应' +
    '惯性参照系时空坐标伽利略洛伦兹闵可夫斯基质能相对论效应尺缩钟慢' +
    '微积分导微积分极限收敛发散级数矩阵向量张量方程函数变量参数系数幂指数对数三角' +
    '概率方差期望分布正态泊松二项均匀离散连续随机事件样本估计' +
    '氧氢氮碳硫磷氯钠钾钙镁铝铁铜锌银金硅硼氟溴碘氦氖氩氪' +
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' +
    'αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΦΨΩ' +
    '，。、；：？！“”‘’（）《》〈〉【】[]{}·—…%＋－×÷＝√∝≈≠≤≥∞∑∫∂∇°±';

  // 最终候选集:去重保序。GB2312 字库已覆盖绝大多数,专业字/符号作补充。
  const CANDIDATES = (function () {
    const seen = new Set();
    const out = [];
    for (const ch of (GB2312_L1 + COMMON_CHARS)) {
      if (seen.has(ch)) continue;
      seen.add(ch);
      out.push(ch);
    }
    return out;
  })();

  let _fontCanvas = null;
  let _fontCtx = null;
  function getFontCtx(size) {
    if (!_fontCanvas) {
      _fontCanvas = document.createElement('canvas');
      _fontCtx = _fontCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (_fontCanvas.width !== size) { _fontCanvas.width = size; _fontCanvas.height = size; }
    return _fontCtx;
  }

  // 用指定字体渲染一个字符,返回二值化字形指纹
  function glyphBits(ch, fontName, size) {
    const S = size || 120;
    const ctx = getFontCtx(S);
    ctx.clearRect(0, 0, S, S);
    ctx.font = Math.round(S * 0.8) + 'px ' + (fontName || FONT_NAME);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, S / 2, S / 2 + 2);
    const d = ctx.getImageData(0, 0, S, S).data;
    let s = '';
    for (let i = 3; i < d.length; i += 4) s += d[i] > 110 ? '1' : '0';
    return s;
  }

  function hamming(a, b) {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
    return n;
  }

  // 扫描所有 <style> 和 styleSheets 里的 @font-face base64
  function collectFontBase64(win) {
    const out = [];
    const fromText = (t) => {
      if (!t || (t.indexOf('@font-face') < 0 && t.indexOf('base64,') < 0)) return;
      const re = /base64\s*,\s*([A-Za-z0-9+/=]{200,})/g;
      let m;
      while ((m = re.exec(t))) out.push(m[1]);
    };
    try {
      const styles = win.document.querySelectorAll('style');
      for (const st of styles) fromText(st.textContent || '');
    } catch (e) { /* ignore */ }
    try {
      const sheets = win.document.styleSheets || [];
      for (let i = 0; i < sheets.length; i++) {
        let rules;
        try { rules = sheets[i].cssRules; } catch (e) { continue; }
        if (!rules) continue;
        for (let j = 0; j < rules.length; j++) if (rules[j].cssText) fromText(rules[j].cssText);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function extractFontBase64(win) {
    const list = collectFontBase64(win);
    if (!list.length) return null;
    let best = list[0];
    for (const b of list) if (b.length > best.length) best = b;
    return best;
  }

  const _fontMap = new Map();   // 加密码点 -> 真实字符
  const _fontDiag = {
    base64Found: false, base64Len: 0, fontLoaded: false, targetCount: 0,
    resolvedCount: 0, samples: [], error: ''
  };

  function applyDecryptText(text) {
    let t = String(text || '');
    if (!_fontMap.size || !t) return t;
    let out = '';
    let changed = false;
    for (const ch of t) {
      const r = _fontMap.get(ch);
      if (r !== undefined && r !== ch) { out += r; changed = true; }
      else out += ch;
    }
    return changed ? out : t;
  }

  // 递归收集所有 iframe 里含加密字体的 window(题目可能在任意深度的 iframe)
  function findFontWindows(rootWin, depth, seen, out) {
    if (!rootWin || depth > 6) return out;
    try { if (seen.has(rootWin)) return out; seen.add(rootWin); } catch (e) { return out; }
    try {
      if (rootWin.document.querySelector('.font-cxsecret') || collectFontBase64(rootWin).length) {
        out.push(rootWin);
      }
    } catch (e) { /* ignore */ }
    try {
      const frames = Array.from(rootWin.document.querySelectorAll('iframe'));
      for (const f of frames) {
        let w = null;
        try { w = f.contentWindow; } catch (e) { continue; }
        findFontWindows(w, depth + 1, seen, out);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  async function decodeFont(win, rootEl) {
    _fontDiag.error = '';
    // 先在传入 win 找;找不到则递归所有 iframe(字体可能在更深的 doHomeWorkNew 层)
    let fontWin = null;
    let b64 = extractFontBase64(win);
    if (b64) fontWin = win;
    if (!b64) {
      const wins = findFontWindows(win || window, 0, new Set(), []);
      for (const w of wins) {
        const b = extractFontBase64(w);
        if (b) { b64 = b; fontWin = w; break; }
      }
    }
    _fontDiag.base64Found = !!b64;
    _fontDiag.base64Len = b64 ? b64.length : 0;
    if (!b64) {
      _fontDiag.error = '未找到字体base64(内联或所有iframe都没有)';
      log('🔍 字体诊断:未找到内联base64字体(可能外链或其他加密方式)', 'warn');
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-no-base64'); } catch (e) {} }, 300); } catch (e) {}
      return false;
    }
    log(`🔍 字体诊断:已提取字体base64(${b64.length}字符),正在加载...`, 'info');
    try {
      const ff = new FontFace(FONT_NAME, 'url(data:font/ttf;base64,' + b64 + ')');
      document.fonts.add(ff);
      await ff.load();
      _fontDiag.fontLoaded = true;
    } catch (e) { _fontDiag.error = '字体加载失败: ' + (e.message || e); log('🔍 字体诊断:字体加载失败: ' + (e.message || e), 'warn'); return false; }

    // 收集乱码目标:优先字体所在文档的 .font-cxsecret 元素,再从题目容器正文收 CJK
    const scanDoc = fontWin && fontWin.document ? fontWin : win;
    const els = Array.from(scanDoc.document.querySelectorAll('.font-cxsecret'));
    const targets = new Set();
    els.forEach((el) => { for (const ch of String(el.textContent || '')) targets.add(ch); });
    if (!targets.size) {
      const scope = (fontWin && fontWin.document && fontWin.document.body) || rootEl || win.document.body;
      const txt = String(scope && (scope.innerText || scope.textContent) || '');
      for (const ch of txt) {
        const c = ch.codePointAt(0);
        if (c >= 0x3400 && c <= 0x9FFF) targets.add(ch);
        if (targets.size >= 1000) break;
      }
      if (targets.size) log(`🔍 字体诊断:从正文收集到 ${targets.size} 个 CJK 候选`, 'info');
    }
    if (!targets.size) { log('🔍 字体诊断:没有目标字符,跳过', 'warn'); return false; }

    // ===== 两阶段字形比对 =====
    // 阶段1:32px 粗筛。候选字库指纹渲染一次,全局共享。
    const S1 = 40, S2 = 120, KEEP = 60;
    log(`🔓 字体解密:预处理 ${CANDIDATES.length} 个候选字(黑体粗筛)...`, 'info');
    const coarseBits = [];
    const t0 = Date.now();
    for (const ch of CANDIDATES) {
      try { coarseBits.push([ch, glyphBits(ch, 'sans-serif', S1)]); } catch (e) { /* ignore */ }
      if (Date.now() - t0 > 20000) { log('字体解密:候选渲染超时,用已渲染部分继续', 'warn'); break; }
    }

    const resolved = new Map();   // target -> { ch, conf, dist }
    for (const target of targets) {
      try {
        const t1 = glyphBits(target, FONT_NAME, S1);
        // 粗筛取最近的 KEEP 个
        const scored = [];
        for (const [ch, bits] of coarseBits) scored.push([hamming(t1, bits), ch]);
        scored.sort((a, b) => a[0] - b[0]);
        const shortlist = scored.slice(0, KEEP);
        // 精排:96px 黑体(实测黑体最接近加密字体)
        const t2 = glyphBits(target, FONT_NAME, S2);
        let best = null, bestD = Infinity, secondD = Infinity;
        for (const [, ch] of shortlist) {
          const d = hamming(t2, glyphBits(ch, 'sans-serif', S2));
          if (d < bestD) { secondD = bestD; bestD = d; best = ch; }
          else if (d < secondD) secondD = d;
        }
        if (!best) continue;
        const total = t2.length || 1;
        // 置信度:距离越小越高;与次近拉开差距越高。形近字(铁/跌)差距小→低置信,留给 AI 纠正。
        const conf = Math.max(0, 1 - bestD / total) * (secondD > bestD ? Math.min(1, (secondD - bestD) / (total * 0.02)) : 0.6);
        // 只采纳足够接近的(96px+黑体 下正确字 dist 通常 < 总位数的 20%)
        if (bestD <= total * 0.22) resolved.set(target, { ch: best, conf, dist: bestD });
      } catch (e) { /* ignore */ }
    }

    // 剔除"没被加密的正常字":加密字体下字形与自身黑体/宋体渲染一致 → 正常字,不映射
    let removed = 0;
    for (const [ch] of Array.from(resolved)) {
      try {
        const t2 = glyphBits(ch, FONT_NAME, 60);
        const selfDist = Math.min(hamming(t2, glyphBits(ch, 'sans-serif', 60)), hamming(t2, glyphBits(ch, 'serif', 60)));
        if (selfDist <= Math.floor(t2.length * 0.05)) { resolved.delete(ch); removed++; }
      } catch (e) { /* ignore */ }
    }
    if (removed) log(`🔍 字体诊断:剔除 ${removed} 个未加密正常字`, 'info');
    _fontDiag.targetCount = targets.size;
    _fontDiag.resolvedCount = resolved.size;

    if (!resolved.size) {
      log('🔍 字体诊断:0 个字符匹配成功,跳过自动作答', 'warn');
      _fontDiag.error = '0 个字符匹配成功';
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-no-match'); } catch (e) {} }, 300); } catch (e) {}
      return false;
    }

    _fontDiag.samples = [];
    let lowConf = 0, changed = 0, sample = '';
    for (const [t, r] of resolved) {
      _fontMap.set(t, r.ch);
      if (r.conf < 0.6) lowConf++;
      if (t !== r.ch) { changed++; if (sample.length < 160) sample += t + '→' + r.ch + ' '; }
      if (_fontDiag.samples.length < 24) {
        _fontDiag.samples.push({
          cp: 'U+' + String(t).codePointAt(0).toString(16).toUpperCase().padStart(4, '0'),
          to: r.ch, dist: r.dist, conf: Math.round((r.conf || 0) * 100) / 100,
          bits: glyphBits(t, FONT_NAME, S2)
        });
      }
    }
    log(`🔓 字体解密完成,还原 ${resolved.size}/${targets.size} 个字符(黑体比对;仅用于发题,页面显示不受影响)` +
      (lowConf ? `,其中 ${lowConf} 个为低置信(形近字,AI 会按上下文纠正)` : ''), 'ok');
    log(`🔍 字体诊断:实际改动 ${changed} 个字符` + (sample ? ',前几个: ' + sample.trim() : ' (0 表示全是正常字)'), 'info');
    if (changed === 0) {
      try { if (typeof probeOn === 'function' && probeOn() && typeof sendProbe === 'function') setTimeout(() => { try { sendProbe('font-changed-zero'); } catch (e) {} }, 300); } catch (e) {}
    }
    return true;
  }
