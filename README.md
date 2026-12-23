# Contur · Evidență PFA

**Contur** este o aplicație web gratuită și open-source pentru evidența contabilă a unei **persoane fizice autorizate (PFA)** din România: facturi (inclusiv bilingve și în valută), încasări și plăți, achiziții, TVA intracomunitar (D390/D301), **RO e-Factura** prin SPV, raport anual și pachet pentru contabil. Rulează pe orice găzduire cu PHP (de exemplu Hostinger), cu MySQL sau SQLite, iar datele rămân la tine.

![Pagina principală](docs/screenshots/acasa.png)

> **Atenție:** Contur te ajută să ții evidența, dar nu înlocuiește un contabil. Verifică întotdeauna sumele, declarațiile și XML-urile e-Factura înainte de depunere sau transmitere (începe cu mediul de **Test** ANAF).

## Cuprins

- [Capturi de ecran](#capturi-de-ecran)
- [Ce face](#ce-face)
- [Cerințe](#cerințe)
- [Pornire locală](#pornire-locală)
- [Instalare pe Hostinger](#instalare-pe-hostinger)
- [RO e-Factura](#ro-e-factura)
- [Ghid de utilizare](#ghid-de-utilizare)
- [Notificări și backup](#notificări-și-backup)
- [Structura proiectului](#structura-proiectului)
- [Teste](#teste)
- [Adresele paginilor](#adresele-paginilor)
- [Versiune și teme](#versiune-și-teme)
- [Contribuții](#contribuții)
- [Licență](#licență)

## Capturi de ecran

Capturile folosesc date fictive.

| | |
|---|---|
| ![Lista de facturi](docs/screenshots/facturi.png) | ![Factură bilingvă emisă](docs/screenshots/factura.png) |
| **Facturi** · filtre pe stare și totaluri pe monedă | **Factură emisă** · bilingvă engleză/română, cu IBAN și curs BNR |
| ![Editorul de facturi](docs/screenshots/factura-noua.png) | ![Raport anual](docs/screenshots/raport-anual.png) |
| **Factură nouă** · ciornă salvată automat, număr alocat la emitere | **Raport anual** · venit brut, cheltuieli, amortizare, venit net |
| ![TVA UE · D390 și D301](docs/screenshots/tva-ue.png) | |
| **TVA UE** · D390 și D301 calculate automat pe lună | |

## Ce face

- **Facturare:** ciorne salvate automat, serii și numerotare cronologică la emitere, facturi bilingve (engleză + română), în lei sau valută cu curs BNR automat, storno, duplicare, modificare înainte de transmiterea în SPV, logo propriu, PDF prin browser.
- **RO e-Factura:** conectare OAuth la ANAF cu certificatul digital, generare XML UBL 2.1 / CIUS-RO, transmitere, verificarea stării și descărcarea facturilor primite din SPV.
- **Clienți și furnizori:** completare automată din ANAF (CUI) și VIES (cod TVA UE), fișa clientului cu istoric și zile medii de plată.
- **Încasări și plăți:** import extras bancar CSV (Revolut, BT, ING, BCR și altele), potrivire automată cu facturile emise și cu achizițiile neplătite, curs BNR pe ziua încasării, categorii de cheltuieli cu procent deductibil recomandat, bonuri fiscale cu poză și plată într-un singur pas.
- **TVA intracomunitar:** D390 (servicii prestate și achiziționate în UE) și D301 (taxare inversă), cu export CSV; mențiunea „Taxare inversă” pe facturi.
- **Raportare:** raport anual, mijloace fixe cu amortizare liniară, estimare D212, **pachet ZIP pentru contabil** (facturi, registre CSV, XML-uri, documente).
- **Timp lucrat:** proiecte pe clienți, cronometru sau intervale manuale, tarif și buget de ore, plus un **link unic cu raport live** pentru client: orele lucrate și istoricul facturilor.
- **Asistent AI:** cu o cheie Claude sau OpenAI, caută pe internet proiecte, licitații, joburi și clienți potriviți activității și locației tale, îți trimite e-mail imediat, zilnic sau săptămânal și te ajută să le contactezi (manual sau automat, cu limite). Poți **vorbi cu el** de pe orice pagină, inclusiv despre sugestiile lui, iar la cerere îți **propune modificări în date** (catalog, clienți, furnizori și altele), pe care le aplici tu.
- **Automatizări:** facturi recurente lunare (ca ciorne), trimiterea facturilor și a reminderelor pe e-mail, alerte pe e-mail (și prin MailerSend) pentru facturile primite în e-Factura și ce ai de făcut, rezumat lunar, calendar cu termene fiscale.
- **Altele:** documente și modele (contracte, procese-verbale), vehicule și foi de parcurs, stoc, angajați și salarizare, ghiduri ANAF (formularul 150, D700, D112), căutare globală (⌘K / Ctrl K).
- **Aspect și limbă:** șapte teme de culori pastel și interfața în română, engleză sau spaniolă, din Setări → Aspect; versiunea instalată apare în subsolul fiecărei pagini.
- **Securitate:** autentificare cu parolă și opțional în doi pași (TOTP), protecție CSRF, limitarea încercărilor de autentificare, cod privat în afara rădăcinii web, backup criptat.

## Cerințe

- PHP 8.1 sau mai nou (recomandat 8.3+) cu extensiile PDO (SQLite și/sau MySQL), BCMath, mbstring, cURL, SimpleXML și Fileinfo;
- opțional: Zip (pachetul pentru contabil) și sodium (backup criptat);
- MySQL / MariaDB sau SQLite;
- HTTPS pentru instalarea publică și pentru e-Factura.

Nu sunt necesare Composer, Node.js sau un pas de build: aplicația este PHP simplu și JavaScript fără biblioteci.

## Pornire locală

Ai nevoie de PHP 8.1 sau mai nou (recomandat 8.3+) cu PDO SQLite, BCMath, mbstring, cURL, SimpleXML și Fileinfo.

```sh
php -S 127.0.0.1:8080 -t public_html
```

Deschide http://127.0.0.1:8080, introdu denumirea și alege o parolă de cel puțin 12 caractere. Modul local folosește SQLite. Completează apoi CUI-ul, adresa și IBAN-ul în Setări.

Datele locale se salvează în `var/` (ignorat de Git). Pentru a folosi alt director, setează variabila `PFA_STORAGE`.

## Instalare pe Hostinger

Pe server ai nevoie doar de directoarele `public_html` și `src`. Le obții în unul din două moduri:

- descarcă arhiva `contur.zip` de la ultima versiune din pagina **Releases** a proiectului; sau
- din codul sursă, creează arhiva cu:

  ```sh
  git archive -o contur.zip HEAD public_html src
  ```

Structura pe server (în directorul domeniului, de exemplu `domains/exemplu.ro/`):

```
public_html/        ← index.php, .htaccess, assets/
src/                ← codul privat (în afara rădăcinii web)
setup.key           ← cheia de instalare (o poți șterge după instalare)
var/                ← creat automat de aplicație (bază SQLite locală, fișiere, e-Factura)
```

1. În hPanel, selectează PHP 8.3 sau mai nou (minimum 8.1) și activează SSL. Pentru MySQL, creează o bază de date și un utilizator în **Baze de date → Management**. Hostinger adaugă un prefix la nume, de exemplu `u123456789_contur`.
2. Încarcă arhiva în directorul domeniului (părintele lui `public_html`) și dezarhiveaz-o. Nu încărca directorul local `var`.
3. Deschide domeniul prin HTTPS. Pornește **asistentul de instalare**:
   - **Server**: verifică versiunea PHP, HTTPS, extensiile, directorul privat și poziția lui `src`. Generează automat cheia de instalare în `var/setup.key`. Deschide fișierul din **Manager de fișiere** și lipește cheia în asistent. Astfel se confirmă că ai acces la găzduire. Poți crea și tu `setup.key` lângă `src` sau poți seta `PFA_SETUP_KEY`.
   - **Bază de date**: alege MySQL (recomandat) sau SQLite. Conexiunea este testată înainte de a continua.
   - **Date PFA**: denumire, CUI, sediu, IBAN, regim TVA. Le poți completa și mai târziu în Setări.
   - **Administrator**: introdu parola de autentificare de două ori; parola trebuie să aibă 12–72 de caractere.
   - **Gata**: asistentul afișează calea exactă pentru sarcina cron zilnică și pașii recomandați: autentificare în doi pași și e-Factura.
4. După instalare, cheia generată se șterge automat. Dacă ai creat manual `setup.key`, șterge-l tu. Directorul privat `var` trebuie să fie accesibil pentru scriere de către PHP. Poți schimba locația prin `PFA_STORAGE`.

`.htaccess` forțează HTTPS, blochează listarea directoarelor, fișierele ascunse și orice script în afară de `index.php`. `src/.htaccess` blochează accesul dacă `src` ajunge din greșeală în rădăcina web.

## RO e-Factura

Pagina **e-Factura** din meniu conectează aplicația la SPV prin OAuth ANAF. Același ghid apare în aplicație, în „Cum obții accesul OAuth pentru e-Factura”.

### Obținerea accesului OAuth

Ce îți trebuie:

- un certificat digital calificat (token USB sau cloud), cu driverul instalat, pentru ca browserul să îl poată cere;
- certificatul înrolat în SPV pentru CUI-ul PFA: anaf.ro → Servicii online → Înregistrare utilizatori → Persoane juridice și alte entități (inclusiv PFA), cu formularul 150 (titular) sau 151 (împuternicit) semnat cu certificatul. Ghidul pas cu pas este în aplicație, la Declarații ANAF → Formularul 150 (și apare ca prim pas pe pagina principală). Arhiva ZIP atașată la formular conține documentul de confirmare, cartea de identitate și rezoluția ONRC, fiecare semnat electronic cu certificatul calificat;
- aplicația instalată pe un domeniu cu HTTPS.

Pași:

1. **Cont de dezvoltator.** Deschide https://www.anaf.ro/InregOauth/ (anaf.ro → Servicii online → Înregistrare utilizatori → Dezvoltatori aplicații). Completează formularul și autentifică-te cu certificatul.
2. **Aplicația OAuth.** În Profil → Editare profil OAuth, alege „Adăugare aplicație”. Completează:
   - Denumire: de exemplu `Contur PFA`;
   - Callback URL: exact `https://domeniul-tau/?api=efactura-callback`. Adresa exactă este afișată pe pagina e-Factura din aplicație;
   - Serviciu: **E-Factura**.
   Generează și copiază **Client ID** și **Client Secret**.
3. **Conectare.** În aplicație, pe pagina e-Factura, introdu Client ID și Client Secret, alege mediul **Test**, salvează și apasă „Conectează cu certificatul”. Pe logincert.anaf.ro alegi certificatul și introduci PIN-ul. ANAF te redirecționează înapoi, iar starea devine „Conectat”.
4. După o factură de probă reușită, schimbă mediul pe **Producție**. Aceleași credențiale funcționează în ambele medii.

Tokenul este valabil 90 de zile și se reînnoiește automat aproximativ un an. După aceea sau după schimbarea certificatului, folosește „Reconectează”.

Probleme frecvente:

- `redirect_uri` invalid: callback-ul din profilul OAuth diferă de cel afișat. Verifică `https`, `www` și `?api=efactura-callback`.
- Browserul nu cere certificatul: verifică token-ul și driverul.
- 403 sau „fără drept pentru CIF”: certificatul nu este înrolat în SPV pentru CUI-ul din Setări.

### Utilizare

1. Configurează accesul ca mai sus.
2. Tokenul se reînnoiește automat.
3. Dintr-o factură emisă: „Trimite în e-Factura” generează XML-ul UBL 2.1 / CIUS-RO 1.0.1 și îl încarcă. „Verifică starea” afișează rezultatul (Validată / Respinsă, cu erorile ANAF). „Previzualizează XML” descarcă fișierul fără a-l trimite. Pentru clienții din afara României se trimite cu `extern=DA`.
4. „Sincronizează cu SPV” verifică facturile în prelucrare și descarcă mesajele din ultimele 60 de zile: facturi primite (ZIP, PDF generat de ANAF și „＋ Achiziție” precompletată), răspunsuri și erori. Sarcina zilnică `src/cron.php` face sincronizarea automat.

Calendarul și lista „De făcut” arată termenul de 5 zile lucrătoare (fără weekend și sărbători legale, conform OUG 89/2025; 5 zile calendaristice pentru facturile emise înainte de 2026) pentru facturile către clienți din România care nu au fost încă transmise. Categoriile TVA folosite automat: S (cotă > 0), AE (taxare inversă către firme din UE, când ai cod TVA sau cod special), O (neplătitor de TVA) și E (plătitor, cotă 0 în România). Verifică XML-ul în mediul de test înainte de producție. Arhivele ANAF descărcate sunt păstrate în `var/efactura` și nu sunt incluse în backupul criptat.

## Ghid de utilizare

### Completarea formularelor

Câmpurile marcate „Obligatoriu” trebuie completate înainte de salvare. Instrucțiunile din fiecare formular explică datele necesare; alte câmpuri sunt disponibile în „Detalii suplimentare”. Pentru sume și cantități zecimale folosește punctul (de exemplu `125.50`). După trimitere, așteaptă confirmarea sau corectează eroarea afișată.

Pe pagina principală, lista „Începe în câțiva pași” te ajută să completezi profilul și să creezi primul client și prima factură. Termenele deschise au legături către înregistrările respective.

La facturi poți crea clientul sau un articol din catalog direct în formular. Poți și să scrii o descriere direct pe factură, fără să o adaugi în catalog; folosește săgețile și Enter pentru a alege o sugestie existentă. Dintr-o factură salvată, „Duplică factura” creează o ciornă separată cu aceleași date comerciale și poziții, dar cu data curentă și scadența implicită; cursul valutar trebuie completat din nou, iar numărul se alocă numai la emitere. În **Setări → Facturi**, alege termenul de plată implicit în zile calendaristice (0–3650; implicit 0). Pentru o factură nouă, scadența este data emiterii plus acest termen; deschide „Date avansate” pentru a modifica datele. Schimbarea termenului din Setări nu modifică ciornele existente. Ciorna se salvează automat, inclusiv pozițiile incomplete. Verifică mesajul de salvare și datele înainte de emitere. Dacă salvarea eșuează, corectează problema și apasă „Salvează ciorna”; la închiderea sau reîncărcarea paginii cu modificări nesalvate, browserul poate cere confirmare.

Facturile emise sunt afișate bilingv, cu engleza prima și traducerea în română; IBAN-ul apare în secțiunea emitentului, iar totalul și detaliile cursului valutar apar la final.

La încasări, plăți și achiziții, verifică data propusă și moneda. Pentru alte monede decât RON, completează cursul în lei. Pentru plăți, procentul deductibil se completează doar după verificarea situației aplicabile; dacă este lăsat gol, aplicația înregistrează 0%.

### Facturi bilingve și previzualizare

În editorul facturii alegi **Limba facturii**: bilingvă (engleză + română) sau doar română. Fiecare poziție are, opțional, denumirea în engleză și detalii în ambele limbi (secțiunea „🌐 Engleză și detalii”). În **Catalog** salvezi serviciul o singură dată, cu denumirea și descrierea în ambele limbi; când îl alegi pe factură, se completează totul automat. „＋ Adaugă în nomenclator” salvează și traducerile. Dacă alegi un serviciu existent și completezi traducerea direct pe factură, apare butonul „💾 Salvează traducerea în nomenclator”, care o adaugă la serviciul din Catalog (fără să modifice prețul sau alte date). Unitatea apare în ambele limbi (de exemplu „month / lună”): pentru unitățile uzuale (buc, oră, ore, zi, lună, an, proiect, pagină etc.) traducerea se completează automat, iar pentru altele o scrii în câmpul „Unitate în engleză” sau în Catalog. Limba se preia de la ultima factură a clientului.

„👁 Previzualizează PDF” arată factura exact cum va fi emisă, fără să o salveze sau să aloce număr, și o poate salva ca PDF din fereastra de tipărire. În e-Factura, denumirea rămâne în română, iar traducerea și detaliile intră în descrierea articolului (maximum 200 de caractere).

### Serii de facturi

În **Serii facturi**, creează codul și introdu primul număr (implicit 1). O factură nouă folosește implicit seria ultimei facturi salvate sau PFA dacă nu există una; poți alege altă serie în formular. La emitere, aplicația alocă următorul număr din seria respectivă. Ciornele nu consumă numere. Seriile cu facturi deja emise continuă de la ultimul număr folosit.

### Ordinea facturilor

Numerele urmează datele: o factură nouă nu poate fi emisă cu o dată anterioară ultimei facturi din aceeași serie (iar la modificare data rămâne între facturile vecine). Pentru o factură care trebuie datată în urmă, folosește o serie separată.

### Modificarea unei facturi emise

Ciornele se editează oricând și se salvează automat. O factură **emisă** se poate modifica cu „✎ Modifică factura” cât timp nu a ajuns la ANAF: numărul și seria rămân aceleași, data trebuie să rămână între facturile vecine din serie (numerotare cronologică), iar modificarea se salvează doar la „Salvează modificările”. Versiunea anterioară rămâne în istoricul (audit log), iar factura arată „Modificată … ultima dată …”. Nu se mai poate modifica după ce a fost încărcată în e-Factura (în prelucrare sau validată) sau dacă are deja o factură storno; atunci corectura se face prin storno și o factură nouă. O factură respinsă de ANAF se poate corecta și retransmite cu același număr.

### Taxare inversă

Mențiunea „Taxare inversă / Reverse charge” apare automat pe facturile fără TVA către firme din UE, când atât PFA-ul, cât și clientul au cod de TVA. Pe o factură anume o poți ascunde din **Plată și mențiuni → Nu afișa mențiunea „Taxare inversă”**; opțiunea se aplică și în XML-ul e-Factura (categoria O în loc de AE) și se păstrează la duplicare, storno și facturile recurente.

### Facturi recurente

Pe o factură emisă, cardul **🔁 Facturare lunară automată** creează în fiecare lună, în ziua aleasă (1–28), o **ciornă** cu aceleași poziții, monedă și limbă; data și scadența se actualizează. `{luna}`/`{month}` din descrieri și mențiuni devin luna facturată („noiembrie 2026” / „November 2026”). Ciornele se creează la deschiderea aplicației și de sarcina programată (cron); nu se emite nimic fără tine. Un singur model per client.

### Trimiterea facturilor pe e-mail

Pe o factură emisă, **✉ Trimite pe e-mail** trimite factura clientului cu mesaj în engleză (clienți străini) sau română, atașând factura ca pagină HTML și, dacă ANAF răspunde, PDF-ul generat de ANAF din factura electronică. Facturile restante au și **✉ Trimite reminder**. Istoricul trimiterilor apare pe factură. Configurare: în **Setări → Expeditor** pune o adresă de pe domeniul tău (creată în hPanel → E-mailuri); răspunsurile vin la adresa de notificări. Trimiterea folosește funcția `mail()` a serverului (funcționează pe Hostinger).

### Logo pe factură

În **Setări → Logo pe factură** alegi ce apare în colțul din stânga sus al facturii: inițiala denumirii (implicit), imaginea ta sau nimic. Imaginea (PNG, JPG, WebP sau SVG) se micșorează automat în browser la cel mult 600 × 200 px și se salvează în baza de date (maximum 60 KB, ca să încapă și în MySQL). „Fără logo” păstrează imaginea pentru mai târziu; „Șterge imaginea” o elimină. Logoul se aplică tuturor facturilor afișate, inclusiv celor emise.

### Documente și exemplarul semnat

**Documente** generează, în format A4 cu antetul și logoul tău: comodat auto, predare-primire auto, declarație de folosire a mașinii, contract de servicii, anexă cu livrabile, proces-verbal de recepție, ofertă, confirmare de comandă (cele pentru clienți și în engleză), contract individual de muncă după modelul-cadru din Ordinul 2171/2022 și fișa postului.

1. Alege modelul din **Documente** sau din pagina unui vehicul, client ori angajat. Datele cunoscute se completează singure; CNP-ul și actul de identitate se scriu o singură dată și sunt propuse la următorul document pentru aceeași persoană.
2. Verifică previzualizarea. Locurile de completat sunt marcate cu galben și devin linii pe hârtie. Din „Editează textul documentului” poți schimba orice.
3. **Salvează și descarcă PDF** deschide fereastra de tipărire: alege „Salvează ca PDF”.
4. După semnare, încarcă scanarea, pozele sau PDF-ul semnat la **Exemplarul semnat**. Documentul apare ca „Semnat” în listă.

Modelele sunt un punct de pornire, nu consultanță juridică: verifică-le cu un specialist înainte de semnare.

### Timp lucrat și raportul pentru client

În **Timp lucrat** creezi un proiect (client, tarif pe oră, buget de ore) și pornești cronometrul; se vede în bara de sus pe orice pagină, iar pe proiectele cu tarif arată și valoarea orelor, în timp real. Poți adăuga și intervale manuale: `1:30`, `1.5` (ore) sau `45m`. Duratele se rotunjesc la minut.

**Proiecte grupate pe client, un link per client.** Pe pagina Timp lucrat, proiectele stau sub clientul lor (cu orele lunii). Raportul se trimite pe client: „🔗 Raport pentru client” dă un singur link cu toate proiectele lui, cu setările de afișare (limba, facturi, tarif, buget, butoane de cerere) alese o dată pentru client. Linkurile vechi, per proiect, merg mai departe până le oprești din pagina proiectului. Clientul poate avea și un buget de ore pentru toate proiectele lui la un loc, pe lângă bugetul fiecărui proiect; apare sub numele clientului, pe pagina proiectelor lui și, dacă alegi, în raport.

**Toate proiectele clientului.** Raportul arată, implicit, toate proiectele aceluiași client, nu doar pe cel din link: sub titlu, clientul alege „Toate proiectele” (orele adunate, cu numele proiectului pe fiecare linie) sau un proiect anume. Fiecare proiect își păstrează setările pentru tarif și buget; cele arhivate apar doar dacă au ore. Bifa „Toate proiectele acestui client” din setările proiectului oprește asta. O cerere trimisă din raport ajunge la proiectul pe care îl privea clientul.

**Cereri din raport.** Sub titlul raportului live, o bară „Ai nevoie de ceva?” are acțiunile la îndemână (idee nouă, mai multe ore, ceva de reparat, o discuție, feedback); la final, „What’s next? / Ce urmează?” le explică pe larg: 💡 o idee nouă, ⏱ mai multe ore, 🛠 ceva de reparat, 📅 o discuție, plus, dacă vrei, serviciile din catalog (cu preț doar dacă arăți tariful). Un clic deschide un formular scurt, cu mesajul început și e-mailul din fișa clientului completat; feedbackul are o notă de la 1 la 5 stele și un comentariu opțional; cererea îți vine pe e-mail (răspunzi direct clientului), apare în „De făcut” și pe pagina proiectului, la „Cereri de la client”, unde o marchezi rezolvată. Pagina e publică, așa că cererile au protecție: doar cu linkul valid, un câmp-capcană pentru roboți, câteva secunde pe pagină și cel mult 3 cereri pe oră și 10 pe zi pentru un link. Butoanele și serviciile se aleg în setările proiectului.

**Pontajul ca tabel.** Comutatorul „Listă / Tabel” (pe pagina Timp lucrat și pe fiecare proiect) arată intervalele unei luni într-un tabel editabil: data, proiectul, ce ai lucrat, durata și dacă e facturabil. Fiecare celulă se salvează când ieși din ea, primul rând adaugă un interval nou, Enter trece pe rândul următor, iar jos ai totalul lunii și orele facturabile. În chat, cu secțiunea „Timp lucrat” bifată, asistentul vede intervalele și proiectele și poate propune intervale noi, corecturi sau ștergeri, pe care le aprobi (și le poți anula).

Pe pagina proiectului, **🔗 Creează linkul** generează o adresă unică (`/report/…`) pe care o trimiți clientului. Raportul se deschide fără cont, în limba aleasă la proiect (română sau engleză; opțional, cu un buton EN / RO pentru vizitator), și se actualizează singur la 15 secunde:

- la ce lucrezi acum, totalurile, graficul orelor pe zi și intervalele cu descrieri, filtrate pe lună;
- **colaborarea voastră**: de când lucrați împreună, cât s-a facturat, cât s-a plătit și toate facturile emise către acel client (din toate proiectele), cu poziții și starea plății.

Din „Modifică proiectul” alegi dacă apar istoricul facturilor, tariful cu valoarea orelor și bugetul. Ciornele, mențiunile, IBAN-ul, datele fiscale și celelalte proiecte nu apar niciodată. Oricine are linkul poate vedea raportul; îl poți înlocui sau opri oricând, iar cel vechi nu mai funcționează.

### Fișa clientului și lista de facturi

Pagina unui client arată istoricul: facturat pe monedă în anul curent, cât mai e de încasat, facturile restante, în câte zile plătește în medie după scadență, dacă are facturare lunară automată și ultimele facturi, plus „＋ Factură pentru client” (pornește de la ultima lui factură). Lista de facturi are filtru pe an și totaluri pe monedă, cu echivalentul în lei și suma de încasat.

### Date client din ANAF și VIES

La clienți și furnizori, **🔎 Completează din ANAF / VIES** citește datele după cod: pentru un CUI românesc (cu sau fără RO) din serviciul public ANAF (denumire, adresă, localitate — inclusiv sectorul la București —, județ, nr. Reg. Com., plătitor de TVA, înregistrare RO e-Factura) și avertizează dacă firma e inactivă fiscal; pentru un cod de TVA din UE (de exemplu DE123456789) verifică în VIES dacă e valid pentru operațiuni intracomunitare și preia denumirea și adresa. Codul se trimite doar către ANAF sau Comisia Europeană, la apăsarea butonului.

### Import extras bancar

**Încasări și plăți → Import CSV** acceptă extrase de la Revolut (personal și Business), BT, ING, BCR și alte bănci:

- coloanele se recunosc automat după nume și se rețin pentru următorul import din același format;
- date ca `2026-11-30 10:22:11`, `30.11.2026`, `30/11/2026` sau `30 nov 2026` și sume ca `1.234,56`, `1,234.56`, `(50.00)`; fie o coloană cu semn, fie coloane separate de încasări și plăți;
- cursul BNR se completează automat pentru fiecare dată și monedă (cursul zilei încasării, cum cere legea pentru PFA);
- încasările se leagă automat de factura deschisă potrivită (număr în explicație, sumă, nume client); când două facturi se potrivesc la fel, alegi tu;
- schimburile valutare între conturile tale, plățile neefectuate și tranzacțiile deja înregistrate nu sunt bifate;
- comisionul (de exemplu coloana Fee din Revolut) se poate salva ca plată separată, deductibilă 100%;
- dublurile sunt recunoscute după conținut, deci poți importa extrase care se suprapun.

### Categorii de cheltuieli

Câmpul „Categorie” sugerează categorii uzuale (software, telefon, comisioane bancare, combustibil, mijloace fixe etc.). Aplicația **recomandă procentul deductibil** și arată motivul sub câmp: întâi ce ai salvat la furnizor, apoi după cuvintele din explicație sau din numele furnizorului (OMV, Petrom, „motorină” → Combustibil 50%; ITP, RCA, service → Întreținere auto 50%; GitHub, hosting → Software 100%), apoi după categoria aleasă. Echipamentele peste 2.500 lei sunt recomandate ca mijloace fixe (0%, se amortizează). O valoare scrisă de tine nu este suprascrisă. Recomandarea nu înlocuiește verificarea situației tale. Raportul anual are o secțiune „Cheltuieli pe categorii”.

**Achiziții și plăți.** La cheltuieli deductibile intră doar **plățile** (evidență în partidă simplă: cheltuiala se deduce când e plătită); achiziția este documentul justificativ. Categoria și procentul deductibil se pun pe achiziție, iar plățile legate de ea le preiau:

- bifa **„Am plătit-o”** din formularul de achiziție creează plata (cu data și mijlocul alese), legată de achiziție;
- pe o plată din *Încasări și plăți* alegi **„Achiziție plătită”**; dacă există o singură achiziție neplătită cu aceeași sumă și monedă, este aleasă automat;
- la importul extrasului, plățile se leagă de achiziția neplătită potrivită (sumă, număr document, furnizor), iar o plată deja înregistrată din „Am plătit-o” (aceeași sumă, în cel mult 7 zile) nu se importă a doua oară;
- lista de achiziții arată starea: Neplătită, Plătită parțial, Plătită; pe achiziție vezi plățile și un link pentru restul.

**＋ Bon fiscal** (în Achiziții sau ⌘K) deschide un formular scurt pentru bonuri: tipul bonului (carburant, service / piese / ITP / RCA, parcare / rovinietă, altceva), suma, plata bifată și poza bonului, atașată la salvare. Pentru mașina folosită și în scop personal, procentul recomandat este 50%.

Bifa „Salvează explicația, categoria și procentul la furnizor” le reține pentru următoarele achiziții de la același furnizor, inclusiv cele adăugate din e-Factura.

### Mijloace fixe și amortizare

**Salariul minim pentru CAS și CASS**: pragurile din D212 (12 și 24 de salarii minime pentru CAS, 6 și 72 pentru CASS) se calculează cu salariul minim brut în vigoare la **1 ianuarie** al anului veniturilor (art. 135^1 din Codul fiscal). Valorile pe ani, cu hotărârea de Guvern care le-a stabilit, sunt în `MINIMUM_WAGES` din `src/service.php`; nu le caută asistentul AI. Un an nou se adaugă când apare hotărârea în Monitorul Oficial; până atunci se folosește ultimul salariu cunoscut, marcat ca neconfirmat. Pe pagina Taxe anuale, baza CAS e precompletată cu minimul legal pentru venitul estimat la final de an, iar fișa D212 arată pragurile anului în lei.

**Datele tale (titularul PFA)**: CNP-ul, domiciliul, actul de identitate și contactul personal se completează o singură dată, în Setări → Datele tale, sau în fereastra care apare când o pagină are nevoie de ele (fișa D212, documentele în care apari ca persoană fizică). Se păstrează separat de profilul PFA, în setarea `holder`, și nu se trimit asistentului AI. CNP-ul e verificat (dată de naștere și cifra de control).

**Mijloace fixe**: echipamentele peste 2.500 lei (laptop, telefon, mobilier, mașină) se amortizează liniar, din luna următoare punerii în funcțiune, pe durata în luni aleasă. Planul pe ani apare pe pagina mijlocului fix, iar amortizarea anului intră automat la cheltuieli deductibile (rezumat, Taxe anuale, Raport anual). Plata facturii se înregistrează cu 0% deductibil.

### TVA UE: D390 și D301 calculate automat

Sus pe pagină, **„Ce depui pentru [luna]”** îți spune direct, pentru D390 și D301, dacă depui sau nu și de ce, din facturile și achizițiile lunii. Pe scurt, pentru servicii (Codul fiscal, art. 278, 307, 316, 317, 326):

| Ce ai făcut în lună | Neplătitor de TVA (cu cod special, art. 317) | Plătitor de TVA (art. 316) |
|---|---|---|
| Ai facturat servicii unei firme din UE | factură fără TVA, „Taxare inversă”; **D390** (P) | la fel; **D390** și D300 |
| Ai cumpărat servicii de la o firmă din UE | **D301** (plătești TVA 21%, fără deducere) și **D390** (S) | taxare inversă în D300 și **D390** |
| Ai cumpărat servicii din afara UE | **D301** pe CUI, fără D390 | taxare inversă în D300 |
| Doar vânzări în România sau către persoane fizice | nimic din acestea | doar D300 |

D390 și D301 sunt obligatorii și pentru neplătitorii de TVA; termenul e 25 ale lunii următoare, iar o lună fără astfel de operațiuni nu cere nicio declarație (nu există declarații „cu zero”). Dacă ai operațiuni cu firme din UE și profilul nu are cod special de TVA, pagina te avertizează (formularul D700). Plătitorilor de TVA aplicația nu le cere D301. Regulile pentru bunuri (achiziții din UE, importuri) sunt altele. Verifică întotdeauna cu contabilul.

**TVA UE · D390** arată, pentru fiecare lună: serviciile prestate clienților din UE (tip **P**) și serviciile cumpărate de la furnizori din UE (tip **S**), grupate pe partener și cod de TVA, cu baza în lei rotunjită; plus baza și TVA-ul de plată (21%) pentru D301 din achizițiile de servicii din străinătate (inclusiv din afara UE). Lipsa codurilor de TVA e semnalată, iar rândurile se descarcă în CSV pentru formularul oficial. Pentru achiziții, completează la furnizor țara (cod ISO) și codul de TVA.

### Ce ai de făcut, la momentul potrivit

Lista „De făcut” de pe prima pagină arată fiecare sarcină abia când îi vine vremea, grupată pe „Termen depășit”, „În următoarele 7 zile” și „Mai încolo”:

- **D390 și D301** apar din 1 ale lunii următoare celei cu servicii prestate sau cumpărate în UE ori din străinătate, cu termen pe 25. La fel statul de plată și **D112**, dacă ai angajați. Se verifică ultimele 6 luni încheiate: o declarație uitată rămâne în listă, marcată ca întârziată, până o înregistrezi la *Depuneri și recipise* sau apeși „Am depus-o deja”. Sub listă, „Urmează” spune ce declarații va aduce luna în curs;
- **facturile primite în e-Factura** (aduse de sarcina programată) apar ca „Adaugă la achiziții factura de la …” până când le adaugi;
- dacă un furnizor din străinătate pe care îl plătești lunar lipsește luna trecută, apare întrebarea „Lipsește factura de la …?”;
- transmiterea în e-Factura dispare când factura e validată sau în prelucrare; **D212** apare din martie; backup-ul, în ultimele zile ale lunii.

### Mementouri: facturi de emis la timp

În **Mementouri** îți notezi ce ai de făcut și când: de exemplu „Facturează reînnoirea domeniului exemplu.ro”, anual pe 15 martie, cu 14 zile înainte, pentru un client, copiind factura de anul trecut. Repetarea poate fi o singură dată, lunar, la 3 luni, la 6 luni sau anual. Pe fiecare factură emisă, cardul **„⏰ Mementouri din această factură”** îți arată liniile ei: bifezi ce vei factura din nou (de exemplu doar domeniul, nu și lucrul făcut o dată), alegi repetarea și data, iar la termen factura se pregătește doar cu acele linii. Aplicația te și întreabă singură, fără AI, când o linie pare să se repete: după cuvinte și unități (domenii ca `exemplu.ro`, găzduire, SSL, licență, abonament, mentenanță, „an”, „lună”) sau pentru că ai facturat aceeași linie aceluiași client și acum o lună, un trimestru sau un an. Întrebarea apare și în „De făcut” pentru facturile din ultimele 30 de zile; „Nu e cazul” o închide.

Când vine vremea, mementoul apare în „De făcut” cu butonul „Pregătește factura” (o copie a facturii alese sau o factură nouă pentru client) și primești e-mail la începutul perioadei de anunț și în ziua respectivă. „✓ Gata” îl mută la data următoare (sau îl încheie, dacă nu se repetă). Mementourile apar și în Calendar.

### Datele firmei (carte de vizită)

Butonul **🪪 CUI** din bara de sus, vizibil și pe telefon, deschide datele PFA: CUI, cod TVA, nr. registrul comerțului, sediu, IBAN-uri, telefon, e-mail și site. O atingere pe un rând îl copiază; poți copia tot, trimite din telefon sau salva ca contact (.vcf). Telefonul, e-mailul de contact și site-ul se completează în Setări. Pe telefon, adaugă pagina pe ecranul principal ca să o ai la o atingere.

### Foaie de parcurs

Pagina **Foaie de parcurs** învață drumurile obișnuite din cele înregistrate și le arată ca scurtături: atingi una, verifici data și salvezi (opțional dus-întors, cu km dublați). Consumul normat se trece o dată la vehicul și se completează singur. **Completează luna** propune drumuri din zilele cu ore lucrate pentru clienții la care ai mai fost (drumul are clientul ales) și din drumurile repetate săptămânal luna trecută; bifezi ce ai făcut și le adaugi pe toate deodată. Foaia lunii are totalul de km și carburantul justificat (km × consum normat) și se poate tipări. Sub foaie treci **kilometrajul de la bord** de la începutul și sfârșitul lunii (începutul se preia din luna trecută): aplicația îți spune câți km nu sunt acoperiți de drumuri, important dacă deduci 100%. Cardul „Sunt obligatorii foile de parcurs?” explică pe scurt când contează: la 50% deductibil (mașină folosită și personal) nu sunt necesare, la 100% (folosire exclusiv pentru activitate) ele sunt dovada. Cu asistentul AI pornit, „💬 Spune-i asistentului unde ai fost” deschide o conversație în care el propune drumurile, iar tu le aprobi.

### Pe telefon, ca aplicație

Contur se poate instala pe ecranul principal (Chrome: „Instalează aplicația”, Safari: Partajare → „Adaugă pe ecranul principal”). Ținând apăsat pe iconiță ai scurtături la datele firmei, un drum nou, un bon fiscal și o factură nouă. Fără internet, aplicația deschide cartea de vizită cu datele salvate pe telefon la ultima deschidere (se șterg la ieșirea din cont); restul are nevoie de conexiune, iar datele nu sunt păstrate în browser.

### Funcțiile pe care nu le folosești

În **Setări → Funcții** debifezi ce nu-ți trebuie: timp lucrat, creștere, asistent AI, e-Factura, TVA UE, angajați și salarizare, vehicule și foaie de parcurs, stoc, mijloace fixe, documente, dosarul anului, calendar, tutoriale. O funcție oprită dispare din meniu, din căutare, de pe prima pagină și din „De făcut”; pentru e-Factura și asistentul AI se opresc și rulările din sarcina programată. Datele rămân și reapar când o activezi din nou. Facturile, clienții, încasările și plățile, achizițiile și setările rămân mereu.

### Limba interfeței: română, engleză, spaniolă

În **Setări → Aspect** alegi limba: română, English sau Español, pentru PFA-urile conduse de străini. Toată interfața se traduce, inclusiv mesajele serverului, datele, lunile și numele țărilor. Asistentul AI scrie sugestiile, noutățile, răspunsurile și precompletarea taxelor în limba aleasă. Rămân neschimbate:
- denumirile oficiale (ANAF, SPV, e-Factura, D212, CAS, CASS);
- facturile, documentele și raportul pentru client, care își păstrează limba lor;
- e-mailurile de notificare;
- datele salvate (categorii, stări), care se afișează doar traduse.

Înainte de instalare, pagina de setup folosește limba browserului (dacă e engleză sau spaniolă) și o păstrează.

### Parteneri

Pagina **Parteneri** (meniul Activitate) adună clienții și furnizorii într-un singur tabel: rolul, CUI-ul, țara, cât le-ai facturat, cât ai cumpărat de la ei, ce e de încasat sau de plătit și ultima operațiune, plus totalurile sus. O firmă care îți e și client, și furnizor (același CUI) apare o singură dată, cu link la ambele fișe. Filtrezi după Toți / Clienți / Furnizori / Ambele sau cauți după nume, CUI ori țară.

### Clienți în lume

Pe pagina **Creștere**, la „Analiza clienților”, harta **Clienți în lume** colorează fiecare țară după ponderea ei în venitul pe ultimele 12 luni (în culoarea temei, de la deschis la închis); țările mici apar ca puncte. Treci cu mouse-ul peste o țară ca să vezi clienții și suma; „Europa” și „Lume” schimbă zona. Sub hartă, tabelul are pe fiecare țară clienții, facturile, venitul pe 12 luni, ponderea, venitul de la început și ultima factură. Contururile vin din Natural Earth (domeniu public), convertite cu `tools/world_svg.py`.

### Raport anual

**Raport anual**: venit încasat, facturat, cheltuieli deductibile, amortizare și venit net estimat; încasări pe client (cu pondere și avertisment de independență peste 80%) și pe monedă; diferențele de curs pe facturile în valută (cursul facturii față de cursul zilei încasării). Export CSV.

### Pachet pentru contabil

Din **Raport anual** (pentru an) sau din **TVA UE** (pentru lună), „⬇ Pachet pentru contabil” descarcă o arhivă ZIP cu: facturile emise, registrul de încasări și plăți (cu categorie, procent deductibil și factura asociată), achizițiile (cu țara și codul de TVA al furnizorului), mijloacele fixe cu amortizarea anului, XML-urile e-Factura și toate documentele atașate. Celulele CSV care încep cu =, +, - sau @ sunt neutralizate. Necesită extensia PHP Zip.

### Rezumatul lunar pe e-mail

Dacă ai completat în Setări e-mailul pentru termene și ai configurat sarcina programată (cron), în primele zile ale lunii primești un rezumat al lunii trecute: încasări și plăți în lei, facturi emise, facturi restante (cu restul de plată) și, după caz, ce ai de depus până pe 25 (D390, D301 cu TVA-ul calculat). Se trimite o singură dată pe lună și doar dacă a existat activitate.

### Căutare globală

Apasă **⌘K / Ctrl K** sau bara „Caută” din partea de sus. Căutarea acoperă tot: facturi (inclusiv textul pozițiilor, traducerile, sumele și indexul e-Factura), clienți, furnizori, plăți, achiziții, catalog, documente (și conținutul lor), vehicule, deplasări, angajați, depuneri, fișiere atașate, facturile primite în SPV, sarcinile din calendar, pagini, setări, ghidurile ANAF și tutorialele. Ignoră diacriticele, toate cuvintele trebuie să se potrivească, iar „Vezi toate rezultatele” deschide pagina de căutare cu rezultatele grupate.

### Liste derulante cu căutare

Toate listele derulante din aplicație (monedă, județ, tip, limbă, stare etc.) au căutare: scrii câteva litere, fără diacritice, și alegi cu săgețile și Enter. Listele scurte (până la 6 opțiuni) nu afișează câmpul de căutare, dar poți tasta prima literă. Lista nativă rămâne ascunsă în formular, așa că salvarea și validarea funcționează la fel.

### Tutoriale și exemple

Pagina **Tutoriale** are ghiduri scurte, cu exemple și butoane care deschid direct formularul precompletat: drumurile cu mașina, stocul, bonurile fiscale, încasarea unei facturi, factura storno și cumpărarea unui laptop. Fiecare secțiune (stoc, vehicule, foaie de parcurs etc.) are o casetă „Ce înseamnă asta?” cu un exemplu, iar câmpurile formularelor arată exemple ca text ajutător.

### Toate funcțiile

Instalare, autentificare, clienți și furnizori, catalog, facturi cu linii și ciorne, numerotare la emitere, storno, curs BNR sau curs manual, listare PDF prin browser, tranzacții cu import CSV local și registru CSV, achiziții, inventar, vehicule, foi de parcurs, documente și atașamente private. Modulul de angajare are pași obligatorii, condiționali și opționali, cu termen REGES-ONLINE. Salarizarea pornește de la valori confirmate și calculează repartizarea între angajat și buget. Declarațiile au ghiduri și evidență pentru starea depunerii, recipise și plată. Estimarea D212 acoperă veniturile din 2026 pentru o singură sursă PFA. Simulatorul de salariu 2026 folosește deduceri și diferențe confirmate de utilizator.

Modelele de documente sunt ciorne editabile. Fluxurile D112, D390 și D301 folosesc în această versiune formularele oficiale externe. Folosește date de test până când verifici toate fluxurile relevante pentru activitatea ta.

## Notificări și backup

### Notificări

Adaugă în hPanel o sarcină PHP pentru fișierul privat `src/cron.php`: zilnic, sau din oră în oră dacă vrei să afli repede de facturile primite. Setări afișează ultima rulare. Completează în Setări **E-mail pentru notificări** și primești un e-mail când:

- apare o factură nouă în e-Factura (cu furnizorul, numărul, suma și arhiva ANAF atașată), ca s-o adaugi la achiziții;
- ANAF respinge o factură transmisă de tine;
- se apropie un termen obligatoriu din calendar (cu 7 zile înainte, cu o zi înainte și când e depășit), inclusiv termenul de 5 zile lucrătoare pentru e-Factura și declarațiile lunare **D390, D301 și D112** pentru lunile în care ai avut operațiuni (nu și pentru cele înregistrate ca depuse, marcate „Am depus-o deja” sau cu funcția oprită);
- o factură emisă nu a fost încasată după scadență;
- o factură recurentă a fost pregătită ca ciornă și trebuie emisă;
- accesul la e-Factura expiră în mai puțin de 14 zile sau sincronizarea cu SPV eșuează.

Fiecare alertă se trimite o singură dată; alertele apărute în aceeași rulare vin într-un singur e-mail. La începutul lunii primești și rezumatul lunii anterioare.

**MailerSend.** În Setări → Notificări pe e-mail poți salva un token API MailerSend (MailerSend → Integrations → API tokens, cu drept de trimitere e-mail). Expeditorul din Setări trebuie să fie pe un domeniu verificat în MailerSend → Domains. Butonul „Trimite un e-mail de test” verifică configurarea. Fără token, notificările pleacă prin PHP `mail()`. Facturile trimise clienților folosesc în continuare `mail()`, pentru că MailerSend nu acceptă atașamente HTML. Dacă trimiterea eșuează, eroarea apare în Setări și alertele se trimit la următoarea rulare.

### Asistent AI

În **Asistent AI** (meniul Activitate) poți adăuga o cheie API **Claude** (de la [platform.claude.com](https://platform.claude.com/settings/keys)) sau **OpenAI** (de la [platform.openai.com](https://platform.openai.com/api-keys)). Plata se face direct la furnizor, după utilizare. Asistentul face patru lucruri, pe care le poți porni separat:

- **Sugestii pentru tine**, din felul în care lucrezi: ore pe săptămână și cât e facturabil, întârzieri la plată, tarife, cheltuieli pe categorii, situația fiscală. Le marchezi „Am făcut” sau „Nu mi se potrivește”, iar data viitoare ține cont;
- **Creșterea afacerii**: idei pentru următoarele luni (poziționare, pachete, marketing, vânzări, parteneriate, produse proprii), fiecare cu primul pas și efortul estimat;
- **Noutăți pentru PFA** din România, cu sursa, data și ce înseamnă pentru tine. Rămân doar cele cu o pagină văzută în rezultate. Citește sursa și confirmă cu contabilul;
- **Oportunități** de lucru găsite online.

Cum funcționează:

- primește doar totaluri, denumirile și prețurile serviciilor, țările clienților și descrierea scrisă de tine. Numele, CUI-urile și adresele clienților, titlurile proiectelor și descrierile orelor nu pleacă de pe server;
- sugestiile și noutățile se cer automat cel mult o dată pe zi, într-o cerere separată de oportunități;
- căutarea continuă pe server după ce închizi pagina;
- caută pe internet (căutarea web a furnizorului, localizată pe orașul și țara ta, unde furnizorul acceptă țara) proiecte, licitații, joburi, granturi, evenimente și clienți potențiali, în sursele alese de tine și în altele relevante;
- păstrează doar oportunitățile cu pagini pe care le-a văzut în rezultatele căutării, fără termene expirate, fără duplicate și fără firmele excluse;
- îți trimite e-mail cu cele de la un scor ales în sus: **imediat** (caută la câteva ore), **zilnic** sau **săptămânal**, din aceeași sarcină programată `src/cron.php`. Butonul „Rulează acum” pornește totul pe loc;
- propune pentru fiecare un mesaj de prezentare pe care îl poți edita și trimite din aplicație. Opțional, poate **contacta automat** oportunitățile foarte potrivite care au o adresă de e-mail publică: cel mult un număr ales pe zi, niciodată de două ori aceleiași adrese sau firme, cu semnătura ta, o opțiune de dezabonare și răspunsurile direcționate către adresa ta de notificări.

**E-mailul cu noutăți** e un buletin numerotat, „Ce contează pentru PFA-ul tău”, în culorile temei alese: „Pe scurt” sus, apoi la fiecare noutate stadiul ei (în vigoare, adoptată și nepublicată, proiect, anunț oficial, termen), contextul, „Ce trebuie să știi”, ce înseamnă pentru tine și „Ce faci acum”. Când un subiect avansează, noutatea apare ca „Update”, legată de cea de data trecută. Urmează sugestiile din cifrele tale, ideea săptămânii și oportunitățile. La final, „Ți-a fost utilă ediția?” cu un clic (foarte utilă, poate fi mai bună, am o sugestie): răspunsul ajunge la asistent, care ține cont de el în edițiile următoare.

**Bon din poză.** La „＋ Bon fiscal” (și la o achiziție nouă), „📷 Fotografiază bonul” trimite poza, micșorată în browser, la asistent. El citește furnizorul și CUI-ul lui, data, suma, moneda, numărul bonului, categoria și litrii de carburant, completează formularul și atașează poza. Furnizorul se potrivește după CUI sau îl adaugi dintr-o atingere. Te avertizează dacă pe bon nu apare CUI-ul PFA-ului (fără el, cheltuiala de obicei nu e deductibilă). Tu verifici și salvezi.

**Cât costă.** Pagina Asistent AI arată costul estimat al lunii (rulări, conversații, bonuri), unde ajunge până la final de lună și cât a fost luna trecută. Estimarea folosește prețurile publice Claude, inclusiv căutările web; pentru OpenAI se numără doar cererile și tokenii.

**Conversații.** Butonul „✧ Întreabă asistentul” din colțul paginii deschide un panou care rămâne deschis cât timp navighezi. Poți pune întrebări generale (prețuri, taxe, clienți, organizare) sau poți porni de la o sugestie, o noutate ori o oportunitate cu „💬 Întreabă”: asistentul primește textul ei și aceleași totaluri ca la rulări, fixate la începutul conversației. Pentru reguli fiscale poate face până la 3 căutări web pe răspuns. Răspunsul se scrie pe server, deci poți închide panoul între timp. Se păstrează ultimele 40 de conversații; dintr-o conversație foarte lungă se uită primele mesaje.

**Modificări în date, cu aprobarea ta.** În panou, la „Date din aplicație”, bifezi ce poate citi asistentul în acea conversație: catalogul, clienții, furnizorii, achizițiile, încasările și plățile, mijloacele fixe, vehiculele sau foaia de parcurs. Abia atunci se trimit înregistrările complete ale secțiunii (cu nume și CUI-uri), la fiecare mesaj, citite din nou de fiecare dată. Îi poți cere o schimbare anume („pune mentenanța la 350 EUR”) sau să curețe datele (diacritice, denumiri unitare, traduceri în engleză, categorii). Asistentul nu scrie nimic singur: fiecare propunere apare ca „înainte → după” și se aplică doar când apeși „Aplică”, prin aceleași verificări ca formularele și cu înregistrare în jurnal. Limite:

- poate adăuga doar în catalog, la clienți, la furnizori, în foaia de parcurs și în pontaj, și poate propune ștergeri doar din catalog (dubluri, servicii pe care nu le mai oferi; facturile emise rămân neschimbate);
- la achiziții, încasări și plăți și mijloace fixe nu poate schimba sumele, datele, monedele, cursurile, tipul, mijlocul de plată și legăturile cu facturile sau achizițiile;
- facturile, seriile, documentele, depunerile, angajații și salarizarea nu îi sunt accesibile;
- o propunere pentru o înregistrare modificată între timp nu se mai aplică; cere una nouă.
- o modificare aplicată se poate **anula** („↶ Anulează”): revin valorile de dinainte, iar o înregistrare adăugată se șterge, cât timp nu ai mai schimbat-o și nu e folosită (de exemplu pe o factură).

Cu Claude, o căutare web costă 0,01 USD (10 USD la 1.000), plus tokenii modelului. Pagina afișează căutările și tokenii folosiți la ultima rulare. Verifică fiecare anunț la sursă înainte să aplici și respectă GDPR când scrii firmelor.

### Backup criptat

**Automat.** În **Setări → Backup automat** alegi o parolă (cel puțin 16 caractere), cât de des (zilnic sau săptămânal) și câte copii să rămână. Sarcina programată face copia bazei și a documentelor, criptată, în `var/backups`; de acolo o descarci din Setări, ca să ai una și în afara serverului. Din parolă se calculează o pereche de chei: serverul păstrează doar cheia publică, deci poate scrie copii, dar nu le poate citi; parola nu se salvează nicăieri și, dacă o pierzi, copiile nu mai pot fi deschise. Dacă un backup nu reușește, apare în „De făcut”.

**De mână.** Cu extensia PHP sodium, rulează `php src/backup.php export copie.contur` și introdu o parolă de cel puțin 16 caractere pe stdin. Pentru a ascunde tastarea parolei într-un terminal Bash, folosește `read -r -s contur_pass; printf '%s\n' "$contur_pass" | php src/backup.php export copie.contur; unset contur_pass`. Documentele și baza sunt incluse. Configurația de conectare la baza de date rămâne specifică instalării.

Pentru restaurare (copii făcute de mână sau automat, cu parola lor), instalează aplicația într-o bază și într-un director de date curate. Oprește accesul web pe durata operațiunii și apelează `php src/backup.php restore copie.contur` prin același mecanism. Arhiva restaurează contul administratorului și setările de autentificare. Parola și cheia TOTP originale vor fi necesare.

## Structura proiectului

```
public_html/        rădăcina web: index.php, .htaccess, assets/app.js, assets/app.css, assets/documents.js (modele de documente),
                    assets/i18n.js și assets/i18n/en.json, es.json (interfața în engleză și spaniolă),
                    assets/report.js, assets/report.css (raportul pentru client), favicon.ico, assets/icon.svg, assets/icon-180.png
src/                codul privat: web.php (rute și API), service.php (logica), efactura.php,
                    notify.php (e-mailuri), scout.php, advice.php și chat.php (asistentul AI și conversațiile), time.php (timp lucrat, raportul clientului), catalog.php (module și ghiduri),
                    backup.php, cron.php, bootstrap.php
tests/              teste PHP și Node (fără dependențe externe)
tools/              unelte care nu se încarcă pe server: harta lumii, textele de tradus (tools/i18n)
docs/screenshots/   capturile din acest README
var/                datele locale (creat automat, nu se publică)
```

## Teste

Testele nu au dependențe externe și nu folosesc baza ta din `var/`: lucrează pe o bază SQLite în memorie sau temporară. Testele cu `browser` în nume rulează în Chrome headless și sunt sărite dacă Chrome nu este instalat.

| Comandă |
|---|
| `php tests/assets.php` |
| `php tests/backup.php` |
| `node tests/bank-import-browser.cjs` |
| `node tests/bank-import.cjs` |
| `node tests/catalog-translation.cjs` |
| `php tests/chat.php` |
| `php tests/company-lookup.php` |
| `node tests/delete-http.cjs` |
| `php tests/digest.php` |
| `php tests/efactura-purchase.php` |
| `node tests/efactura-deadline.cjs` |
| `node tests/efactura-ui.cjs` |
| `php tests/email.php` |
| `php tests/export.php` |
| `node tests/f150-guide.cjs` |
| `node tests/features-ui.cjs` |
| `node tests/http-e2e.cjs` |
| `node tests/invoice-amend-ui.cjs` |
| `php tests/invoice-amend.php` |
| `node tests/invoice-bilingual.cjs` |
| `node tests/invoice-description.cjs` |
| `php tests/invoice-drafts.php` |
| `node tests/invoice-due.cjs` |
| `node tests/invoice-vat.cjs` |
| `php tests/notify.php` |
| `php tests/purchase-payments.php` |
| `node tests/purchase-payments-ui.cjs` |
| `node tests/logo-ui.cjs` |
| `php tests/logo.php` |
| `php tests/odometer.php` |
| `node tests/offline-browser.cjs` |
| `node tests/pages-browser.cjs` |
| `php tests/receipt.php` |
| `php tests/recurring.php` |
| `node tests/report-requests-browser.cjs` |
| `php tests/reminders.php` |
| `php tests/scout.php` |
| `node tests/search.cjs` |
| `node tests/select-browser.cjs` |
| `php tests/time.php` |
| `node tests/documents.cjs` |
| `node tests/tutorials.cjs` |
| `node tests/vat-report.cjs` |

Pentru toate odată:

```sh
for t in tests/*.php; do php "$t" || echo "EȘUAT: $t"; done
for t in tests/*.cjs; do node "$t" || echo "EȘUAT: $t"; done
```

`tests/http-e2e.cjs` pornește un server PHP real pe o bază temporară, instalează aplicația, se autentifică și verifică principalele operații prin HTTP, inclusiv protecția CSRF. `tests/pages-browser.cjs` deschide toate paginile aplicației în Chrome și verifică să nu apară erori.

## Adresele paginilor

Fiecare pagină are o adresă proprie: `/invoices`, `/invoices/new`, `/clients/<id>`, `/vat/2026-11`; filtrele și câmpurile precompletate rămân după `?`. Regula din `public_html/.htaccess` trimite aceste adrese la `index.php`, deci fișierul (ascuns în unele programe FTP) trebuie încărcat; serverul PHP local nu are nevoie de el. Aplicația merge și într-un subdirector. Linkurile vechi (`?page=…`, `?report=…`) funcționează în continuare, iar API-ul și callback-ul ANAF rămân la `?api=…`.

## Versiune și teme

Versiunea din subsol este `APP_VERSION` din `src/catalog.php`; mărește-o la fiecare lansare. Data de lângă ea este a celui mai nou fișier din `src/` și `assets/`.

O temă nouă înseamnă un rând în `THEMES` (`src/catalog.php`) și un bloc `[data-theme=…]` în `app.css`.

### Traduceri

Paginile se scriu în română. `assets/i18n.js` traduce în browser ce apare pe pagină, din `assets/i18n/<limbă>.json`. Acolo, fiecare text românesc are traducerea lui, iar `{0}`, `{1}` țin locul valorilor (`"Ai {0} facturi": "You have {0} invoices"`).

Ce nu trebuie tradus stă într-un element cu `translate="no"` (factura, documentul).

După ce adaugi texte noi:
1. Rulează extragerea din `tools/i18n` (instrucțiunile sunt în `extract.cjs`).
2. Rulează `node tools/i18n/missing.cjs`, care arată ce lipsește din fiecare limbă.
3. Rulează `UI_LANG=en node tests/pages-browser.cjs` (sau `UI_LANG=es`). Testul deschide toate paginile în limba aleasă și numără textele rămase în română. Cu `UI_MISSES=fișier.json` le scrie și în fișier.

O limbă nouă înseamnă un rând în `LANGUAGES` (`src/catalog.php`), un dicționar în `assets/i18n/` și codul ei în `i18n.js`.

## Contribuții

Problemele și propunerile sunt binevenite în secțiunea Issues. Pentru modificări de cod, deschide un pull request și rulează testele înainte. Regulile fiscale se schimbă des: dacă observi o regulă depășită (cote TVA, formulare, termene), te rog să incluzi și sursa oficială (ANAF, Monitorul Oficial).

## Licență

[MIT](LICENSE). Software-ul este oferit „ca atare”, fără nicio garanție; autorii nu răspund pentru erori în evidență, declarații sau facturi.
