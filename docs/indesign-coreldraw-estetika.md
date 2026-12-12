# InDesign va CorelDRAW: estetika rejasi

Maqsad: Oversells bergan InDesign va CorelDRAW fayllari oçilganda dizayner uçun «tayyor,
çiroyli, professional» körinsin. Hamma narsa uslublar orqali bölsin, qölda tuzatiş kerak bölmasin.

## Hozir nima bor

- InDesign: xatboşi va belgi uslublari, master sahifalar, kolontitullar (bob nomi, bet raqami),
  baş harf (drop cap), bazaviy çiziqlar tormi, 3 mm bleed, jadvallar, formulalar vektor rasm.
- CorelDRAW: kitob PDF, sahifalar alohida, muqova (RGB va CMYK), egri çiziqli PDF, şriftlar.

## Nima yetişmaydi

- Oversells'da yoqilgan bezaklar InDesign'ga ötmaydi:
  - microtype (hoşiyadagi harflarni optik tekislaş);
  - yolğiz qator nazorati (bet boşida/oxirida bitta qator qolmasligi);
  - bob boşi va oxiridagi naqşlar (yulduzçalar, çiziq, gul).
- Jadval, katak va ob'ekt uslublari yöq: hammasi «Basic Table», ramkalar uslubsiz.
- Ranglar RGB'da, bosmaxona uçun CMYK nusxasi yöq.
- InDesign'da mundarija (TOC) uslubi yöq: dizayner uni qölda sozlaşi kerak.
- CorelDRAW uçun kesiş belgilari (crop marks), rang palitrasi va muqova çiziqlari (umurtqa,
  bleed) yöq.

## Bosqiçlar

**E. Tipografiya va bezaklar InDesign'ga.** ✅ *Bajarildi (2026-12-13).*
- microtype → InDesign'ning optik hoşiya tekislaşi (Optical Margin Alignment).
- Yolğiz qator nazorati → «Keep Lines Together» (kamida 2 qator).
- Bob naqşlari InDesign'da ham körinadi: yulduzçalar yoki gul matn bölib, çiziq esa xatboşi
  çizig'i (Paragraph Rule) bölib.
- Ligaturalar va kerning: OpenType ligaturalar va «Optical» kerning sarlavhalarda yoqiladi.
- Matnni tekislaş sozlamalari: Adobe Paragraph Composer, söz oraliği 80–100–133 %.
- Natija: hammasi qilindi. Söz böliş tili («[No Language]») özgarmadi: InDesign'da özbek tili
  yöq, tekşirilmagan til yozuvi faylni oçişni buzişi mumkin. Dizayner «Normal» uslubida tilni
  bir marta tanlaydi (lotin uçun Turkish, kirill uçun Russian).

**F. Uslublar to'plami (InDesign).** ✅ *Bajarildi (2026-12-13).*
- Jadval uslubi «Oversells jadval»: sarlavha qatori (qalin, och fon), toq/juft qatorlar uçun
  juda och fon (ixtiyoriy), booktabs çiziqlari uslubda.
- Katak uslublari: «Sarlavha katagi», «Oddiy katak».
- Ob'ekt uslublari: «Formula» (matn içida, çegarasiz), «Rasm» (markazda, pastda joy),
  «Rasm izohi».
- Mundarija uslubi (TOC style): bob va bölim darajalari, nuqtali yöl bilan bet raqamigaça.
  InDesign'da Layout → Table of Contents bilan bir bosişda chiqadi.
- Barça uslublar papkalarda: «Matn», «Izohlar», «Jadvallar», «Mundarija», «Bezaklar», «Sahifa»
  (sarlavhalar eng tepada, papkasiz).
- Natija: hammasi qilindi. Sarlavha qatori faqat booktabs jadvallarida aniqlanadi (\toprule …
  \midrule); \hline jadvallarida har qatorda bir xil çiziq, sarlavhani taxmin qilmaymiz.
  Toq/juft qator foni qöşilmadi (LaTeX jadvalidan farq qiladi, kerak bölsa InDesign'da jadval
  uslubida bir bosişda yoqiladi). Qayta import qilganda «Izoh 2» kabi takror uslublar endi
  yiğilmaydi.

**G. Ranglar va bosma.** ✅ *Bajarildi (2026-12-13).*
- Barça ranglar InDesign'da CMYK nusxasi bilan ham (namunalar paneli toza va tartibli).
- Rang guruhi «Oversells kitob» (kitob ranglari bir joyda).
- CorelDRAW paketiga kitob ranglari palitrasi (.xml, Corel palitrasi).
- Bosmaxona uçun PDF: kesiş belgilari va 3 mm bleed bilan («… - bosma uçun.pdf»).
- Muqova uçun yordamçi qatlam: umurtqa, bukliş va bleed çiziqlari (alohida PDF, çop
  etilmaydigan körsatma sifatida).

Har bosqiçdan keyin: testlar, haqiqiy tekşiruv (IDML ni qayta öqiş, PDF'larni tekşiriş),
README, PLAN, commit, ilovani yangilaş. InDesign va CorelDRAW'ning özida tekşirib bölmaydi,
çunki ular bu kompyuterda yöq.

## G bosqiç natijasi

- InDesign: har rang öz uslubi nomi bilan («Iqtibos», «Muqova: old tomoni»), yonida CMYK
  nusxasi; «Oversells kitob» va «Bosma uçun (CMYK)» guruhlarida. Muqova ranglari ham qöşildi.
- CorelDRAW paketi: «Ranglar» papkasida .xml (CorelDRAW palitrasi) va .ase (Adobe) fayllari;
  «… - bosma uçun.pdf» (kesiş belgilari, bet raqami, TrimBox); «… - muqova (yordamçi
  çiziqlar).pdf» (kesiş, bleed, umurtqa, xavfsiz hudud).
- CMYK qiymatlari oddiy formula bilan: boşlanğiç nuqta, bosmaxona profili biroz farq qilişi
  mumkin (OQING.txt da yozilgan).
- InDesign va CorelDRAW'ning özida oçib körilmagan.

Reja töla bajarildi (E, F, G).
