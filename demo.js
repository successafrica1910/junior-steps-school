/* Sample data for trying the system. Loaded only when chosen at first setup or from Settings. */
const Demo = {
  load() {
    const S = DB.settings, Y = S.year;
    const first = { Female: ['Tariro', 'Rutendo', 'Nyasha', 'Chipo', 'Tendai', 'Ruvimbo', 'Kudzai', 'Fadzai', 'Vimbai', 'Anesu', 'Ropafadzo', 'Tanaka'], Male: ['Tinashe', 'Farai', 'Takudzwa', 'Tafadzwa', 'Kudakwashe', 'Munyaradzi', 'Tatenda', 'Panashe', 'Ngonidzashe', 'Simbarashe', 'Blessing', 'Tawanda'] };
    const sur = ['Moyo', 'Chikwanha', 'Mutasa', 'Ncube', 'Shumba', 'Chirwa', 'Mapfumo', 'Gumbo', 'Zvobgo', 'Marufu', 'Dube', 'Mhlanga', 'Chiweshe', 'Muchena', 'Sibanda'];
    const fee = { 'ECD': [['Tuition', 120], ['Levy', 20]], 'Primary': [['Tuition', 180], ['Levy', 30], ['Sports & ICT', 15]], 'O Level': [['Tuition', 260], ['Levy', 40], ['Science lab', 20]], 'A Level': [['Tuition', 300], ['Levy', 40], ['Science lab', 25]] };
    S.levels.forEach(l => S.fees[l.id] = fee[l.stage].map(([item, amount]) => ({ item, amount })));
    Object.assign(S.school, { address: 'Masvingo, Zimbabwe', phone: '+263 39 226 0000', website: 'https://juniorsteps.example', emails: ['info@juniorsteps.example', 'bursar@juniorsteps.example'], gps: '-20.0637, 30.8277' });
    let n = 0; const rnd = a => a[Math.floor(Math.random() * a.length)];
    S.levels.forEach((l, li) => {
      for (let k = 0; k < 5; k++) {
        const g = k % 2 ? 'Male' : 'Female', age = 3 + li, sn = rnd(sur);
        const s = DB.put('students', { firstName: rnd(first[g]), surname: sn, gender: g, dob: `${Y - age - 1}-${String(1 + (k * 2 + li) % 12).padStart(2, '0')}-${String(3 + k * 5).padStart(2, '0')}`,
          level: l.id, stream: l.streams[k % l.streams.length], status: k === 0 ? 'New' : 'Returning', enrolDate: k === 0 ? `${Y}-01-10` : `${Y - 1 - (k % 3)}-01-12`,
          parentName: `${rnd(first[k % 3 ? 'Female' : 'Male'])} ${sn}`, relation: k % 3 ? 'Mother' : 'Father', parentPhone: '+26377' + String(1000000 + Math.floor(Math.random() * 8999999)), address: 'Masvingo', boarding: li > 9 && k % 2 ? 'Boarder' : 'Day',
          admNo: 'JS' + String(Y).slice(2) + '-' + String(++n).padStart(5, '0') });
        s.history = [{ year: Y, level: s.level, stream: s.stream, status: s.status }]; DB.put('students', s);
        const items = S.fees[l.id].map(f => ({ ...f })), total = items.reduce((a, x) => a + x.amount, 0);
        DB.put('invoices', { invNo: 'INV' + String(n).padStart(5, '0'), studentId: s.id, year: Y, term: S.term, date: `${Y}-01-08`, items, total, kind: 'term' });
        const paid = [total, total, total * 0.5, total, 0][k];
        if (paid) DB.put('payments', { receiptNo: 'RC' + String(n).padStart(5, '0'), studentId: s.id, year: Y, term: S.term, date: `${Y}-01-${String(9 + k).padStart(2, '0')}`, amount: paid, method: rnd(['Cash', 'EcoCash', 'Bank transfer']), payer: s.parentName, by: 'Demo' });
        S.subjects[l.school].slice(0, 6).forEach(sub => DB.put('results', { studentId: s.id, year: Y, term: S.term, subject: sub, school: l.school, mark: 35 + Math.floor(Math.random() * 60), comment: '' }));
      }
    });
    DB.device.counters = { adm: n, inv: n, rcpt: n }; DB.saveDevice();
    S.published[`${Y}-T${S.term}-primary`] = true;
    DB.saveSettings();
  }
};
