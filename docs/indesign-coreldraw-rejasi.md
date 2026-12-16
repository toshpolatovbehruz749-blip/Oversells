# InDesign va CorelDRAW: mukammal darajaga olib çiqiş rejasi

Sana: 2026-12-12. Taqqoslandi: InDesign 2026 (21.x), CorelDRAW Graphics Suite 2026.

## Hozir nima bor

- **InDesign'ga eksport (.idml):** matn, sarlavhalar, uslublar, izohlar, rasmlar, masterlar,
  kolontitullar, sahifa ölçami va hoşiyalar ötadi. «InDesign'da oçiş» tugmasi bir bosişda oçadi.
- **InDesign'dan import:** .idml yangi loyihaga aylanadi (matn, uslublar, sahifa ölçami).
- **CorelDRAW:** kitobning PDF'i, muqova, rasmlar va şriftlar paketi. «CorelDRAW'da oçiş» tugmasi bor.

## Nimasi kam (eng muhimidan boşlab)

| # | Kamçilik | Hozir | Kerak |
|---|----------|-------|-------|
| 1 | **Formulalar** | InDesign'da oddiy matn bölib qoladi (x², √D), murakkablari LaTeX kod bölib çiqadi | Har formula kitobdagidek aniq vektor rasm bölib, satr içida töğri balandlikda turadi |
| 2 | **Çizmalar (TikZ)** | «[Chizma]» degan yozuv qoladi | Çizma vektor rasm bölib öz joyida turadi |
| 3 | **Jadvallar** | Kataklar tab bilan ajratilgan matn | InDesign'ning haqiqiy jadvali (qator, ustun, çiziqlar, birlaştirilgan kataklar) |
| 4 | **Şriftlar** | Noto Serif kabi şriftlar «yöq» deb çiqadi | Kitobdagi barça şriftlar paket içida, InDesign va CorelDRAW ularni öziga yoqadi |
| 5 | **CorelDRAW'da matn** | Şrift yöq bölsa, matn boşqa şriftga almaşadi | Şriftlar avtomatik örnatiladi. Ikkinçi variant: matni egri çiziqqa aylantirilgan PDF (kitobdagidek aniq) |
| 6 | **CorelDRAW'da sahifalar** | Bitta katta PDF | Har bet alohida fayl ham bor (katta kitob sekin oçilmaydi), muqova CMYK'da |
| 7 | **InDesign'dan qaytariş** | Jadvallar faqat matn, rasmlar faqat ro'yxatda | Jadvallar va rasmlar ham loyihaga töla qaytadi |

## Bosqiçlar

**A. Formulalar va çizmalar InDesign'da kitobdagidek (1, 2).** ✅ *Bajarildi (2026-12-12).* Eng katta farq şu: matematika
kitobida formula har sahifada bor. Har formula va çizma Oversells'ning özida (xavfsiz
konteynerda) alohida PDF qilib yasaladi va IDML'ga satr içidagi rasm bölib qöyiladi. Balandligi
LaTeX'ning özi ölçagan qiymatdan olinadi, şuning uçun formula satrdan sakramaydi.

**B. Haqiqiy jadvallar (3).** ✅ *Bajarildi (2026-12-12).* `tabular` jadvallari InDesign jadvaliga aylanadi: ustun
kengliklari, tekislaş, çiziqlar, `\multicolumn`. Import tomonida InDesign jadvali yana
`tabular` bölib qaytadi.

**C. Şriftlar hamma joyda (4, 5).** ✅ *Bajarildi (2026-12-12).* Kitobda işlatilgan şriftlar paketga qöşiladi: InDesign'ga
«Document fonts», CorelDRAW'ga «Shriftlar». Yordamçi dastur ularni sizning şriftlar papkangizga
örnatadi. CorelDRAW uçun matni egri çiziqqa aylantirilgan PDF ham beriladi.

**D. CorelDRAW paketi (6) va InDesign'dan töla qaytariş (7).** ✅ *Bajarildi (2026-12-12).*

## Tekşiruv

Har bosqiç avtomatik testlar bilan tekşiriladi: IDML tuzilişi, qayta import, formulalar
PDF'ga töğri çiqişi. Hozir bu kompyuterda InDesign ham, CorelDRAW ham örnatilmagan. Şuning
uçun oxirgi körinişni dasturning özida siz tekşirasiz yoki ular örnatilganda men tekşiraman.

## A bosqiç natijasi

- Barça formulalar va çizmalar kitobning öz sozlamalari (şrift, ölçam, makrolar) bilan bitta
  `Links/formulalar.pdf` ga yasaladi, har biri bir sahifa. InDesign'da ular satr içidagi
  vektor rasm: oddiy formula matn çizig'ida turadi, kasr kabi baland formula satr oralığini
  özi kengaytiradi.
- Bir xil formula bir marta yasaladi. Matn özgarmasa, qayta eksport darhol (keşdan) böladi.
- Har rasmda formulaning LaTeX kodi saqlanadi: InDesign faylini Oversells'ga qaytib import
  qilsangiz, formula va çizma yana LaTeX bölib tiklanadi.
- LaTeX xatosi bölsa, formulalar avvalgidek matn bölib qoladi va ogohlantiriş çiqadi.
- InDesign bu kompyuterda yöq: tuzilma, qayta import va haqiqiy kompilyatsiya tekşirildi,
  InDesign'ning özida oçib körilmagan.

## B bosqiç natijasi

- `tabular`, `tabularx`, `longtable` jadvallari InDesign'ning haqiqiy jadvali bölib ötadi:
  ustun kengliklari, tekislaş, vertikal va gorizontal çiziqlar (booktabs qalinligi bilan),
  birlaştirilgan kataklar (`\multicolumn`, `\multirow`), katak içidagi formulalar rasm bölib.
- InDesign'dagi istalgan jadval Oversells'ga qaytib import qilinganda `tabular` böladi.
  Oversells'dan çiqqan jadval aynan öşa LaTeX kodi bölib qaytadi.
- InDesign'ning özida oçib körilmagan: tuzilma, qayta import va kompilyatsiya tekşirildi.

## C bosqiç natijasi

- Kitob qaysi şriftlarda terilgan bölsa (masalan Noto Serif'ning oddiy, qalin, kursiv
  fayllari), şular InDesign paketiga («Document fonts») va CorelDRAW paketiga («Shriftlar»)
  qöşiladi. Ular PDF'dan aniqlanadi, şuning uçun avval loyihani kompilyatsiya qiliş kerak.
  Barçasi bepul litsenziyali.
- CorelDRAW paketida yana «… - egri chiziqli.pdf» bor: matni egri çiziqqa aylantirilgan,
  heç qanday şriftsiz kitobdagidek aniq körinadi (bosmaxona uçun qulay).
- «CorelDRAW'da oçiş» tugmasi şriftlarni Mac'ga özi örnatadi (borini qayta yozmaydi).
- Eski Type1 TeX şriftlari InDesign'da işlamaydi, ular haqida ogohlantiriş çiqadi.
- InDesign va CorelDRAW'ning özida oçib körilmagan.

## D bosqiç natijasi

- CorelDRAW paketida kitobning har beti alohida PDF («Sahifalar/001.pdf» …): katta kitobning
  kerakli qismini tez oçiş mumkin. Muqovaning bosmaxona uçun CMYK nusxasi ham bor.
- InDesign'dan import endi InDesign paketining ZIP faylini ham qabul qiladi (InDesign'da
  File → Package bilan yasaladi, «⬇ InDesign» tugmasi bergan ZIP ham bölaveradi). Rasmlar
  rasmlar/ papkasiga tuşadi va matndagi öz joyiga `\includegraphics` bölib qöyiladi, şriftlar
  fonts/ papkasiga. Sahifada erkin turgan rasmlar main.tex boşida körsatiladi.
- Tekşirildi: Oversells → InDesign paketi → qaytib Oversells: matn, formulalar, jadval,
  şriftlar qaytdi va loyiha xatosiz kompilyatsiya böldi.
- InDesign va CorelDRAW'ning özida oçib körilmagan.

Reja töla bajarildi (A, B, C, D).
