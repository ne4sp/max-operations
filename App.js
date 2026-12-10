import React, { useState, useEffect } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Alert, ActivityIndicator, ScrollView, TextInput, Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@maximum_requests';
const SETTINGS_KEY = '@maximum_settings';
const ADMIN_PASSWORD = 'admin123'; // Пароль администратора (поменяй на свой)

const defaultSettings = {
  tenants: ['МВидео', 'Zolla', 'Максик', 'Другой'],
  categories: ['Сантехника', 'Электрика', 'Клининг', 'Другое'],
  tenantFloors: { 'МВидео': '1 этаж', 'Zolla': '2 этаж', 'Максик': '3 этаж', 'Другой': '1 этаж' }
};

export default function App() {
  const [screen, setScreen] = useState('home');
  const [adminAuth, setAdminAuth] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [category, setCategory] = useState('Сантехника');
  const [floor, setFloor] = useState('1 этаж');
  const [tenant, setTenant] = useState('МВидео');
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [requests, setRequests] = useState([]);
  const [settings, setSettings] = useState(defaultSettings);
  const [newTenant, setNewTenant] = useState('');
  const [newCategory, setNewCategory] = useState('');

  useEffect(function() { 
    loadRequests(); 
    loadSettings();
  }, []);

  function loadRequests() {
    AsyncStorage.getItem(STORAGE_KEY).then(function(stored) {
      if (stored) {
        var parsed = JSON.parse(stored);
        setRequests(parsed);
      }
    });
  }

  function loadSettings() {
    AsyncStorage.getItem(SETTINGS_KEY).then(function(stored) {
      if (stored) {
        var parsed = JSON.parse(stored);
        setSettings(parsed);
      }
    });
  }

  function saveRequests(newRequests) {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(newRequests));
    setRequests(newRequests);
  }

  function saveSettings(newSettings) {
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(newSettings));
    setSettings(newSettings);
  }

  function handleAdminLogin() {
    if (adminPassword === ADMIN_PASSWORD) {
      setAdminAuth(true);
      setAdminPassword('');
      Alert.alert('Вход выполнен', 'Добро пожаловать, администратор!');
    } else {
      Alert.alert('Ошибка', 'Неверный пароль');
    }
  }

  function addTenant() {
    if (newTenant.trim()) {
      var newSettings = Object.assign({}, settings);
      newSettings.tenants = settings.tenants.concat([newTenant.trim()]);
      newSettings.tenantFloors = Object.assign({}, settings.tenantFloors);
      newSettings.tenantFloors[newTenant.trim()] = '1 этаж';
      saveSettings(newSettings);
      setNewTenant('');
      Alert.alert('Добавлено', 'Магазин "' + newTenant + '" добавлен');
    }
  }

  function addCategory() {
    if (newCategory.trim()) {
      var newSettings = Object.assign({}, settings);
      newSettings.categories = settings.categories.concat([newCategory.trim()]);
      saveSettings(newSettings);
      setNewCategory('');
      Alert.alert('Добавлено', 'Категория "' + newCategory + '" добавлена');
    }
  }

  function removeTenant(tenantToRemove) {
    var newSettings = Object.assign({}, settings);
    newSettings.tenants = settings.tenants.filter(function(t) { return t !== tenantToRemove; });
    delete newSettings.tenantFloors[tenantToRemove];
    saveSettings(newSettings);
    Alert.alert('Удалено', 'Магазин "' + tenantToRemove + '" удален');
  }

  function removeCategory(categoryToRemove) {
    var newSettings = Object.assign({}, settings);
    newSettings.categories = settings.categories.filter(function(c) { return c !== categoryToRemove; });
    saveSettings(newSettings);
    Alert.alert('Удалено', 'Категория "' + categoryToRemove + '" удалена');
  }

  function handleSubmit() {
    setIsSubmitting(true);
    var newReq = {
      id: Date.now(),
      tenant: tenant,
      category: category,
      floor: floor,
      comment: comment,
      photo: null,
      status: 'new',
      createdAt: new Date().toLocaleString('ru-RU'),
      synced: false
    };
    var updated = [newReq].concat(requests);
    saveRequests(updated);
    setIsSubmitting(false);
    setComment('');
    Alert.alert('Готово', 'Заявка сохранена!', [{ text: 'OK', onPress: function() { setScreen('home'); } }]);
  }

  function handleTakeRequest(id) {
    var updated = requests.map(function(r) {
      if (r.id === id) return Object.assign({}, r, { status: 'in_progress', assignedTo: 'Мастер', synced: true });
      return r;
    });
    saveRequests(updated);
    Alert.alert('Принято', 'Заявка в работе');
  }

  function handleCompleteRequest(id) {
    // Переходим на экран добавления фотоотчета
    setScreen('photo_report');
    setPhotoRequestId(id);
  }

  const [photoRequestId, setPhotoRequestId] = useState(null);
  const [photoReport, setPhotoReport] = useState(null);

  function submitPhotoReport() {
    if (!photoReport) {
      Alert.alert('Ошибка', 'Добавьте фотоотчет');
      return;
    }
    var updated = requests.map(function(r) {
      if (r.id === photoRequestId) {
        return Object.assign({}, r, { status: 'done', completedAt: new Date().toLocaleString('ru-RU'), synced: true, photoReport: photoReport });
      }
      return r;
    });
    saveRequests(updated);
    setPhotoReport(null);
    setPhotoRequestId(null);
    Alert.alert('Выполнено', 'Фотоотчет добавлен!');
    setScreen('home');
  }

  function simulateSyncAll() {
    var updated = requests.map(function(r) { return Object.assign({}, r, { synced: true }); });
    saveRequests(updated);
    Alert.alert('Синхронизация', 'Все заявки отправлены!');
  }

  // Экран входа администратора
  if (screen === 'admin_login') {
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('home'); }}>
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Вход администратора</Text>
          <TextInput
            style={styles.textInput}
            placeholder="Введите пароль"
            secureTextEntry={true}
            value={adminPassword}
            onChangeText={setAdminPassword}
          />
          <TouchableOpacity style={styles.submitBtn} onPress={handleAdminLogin}>
            <Text style={styles.submitText}>ВОЙТИ</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // Экран настроек администратора
  if (screen === 'admin_settings') {
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('home'); setAdminAuth(false); }}>
            <Text style={styles.backText}>Выйти из админки</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Настройки</Text>
          
          <Text style={styles.sectionTitle}>Магазины:</Text>
          {settings.tenants.map(function(t) {
            return (
              <View key={t} style={styles.settingItem}>
                <Text style={styles.settingText}>{t} ({settings.tenantFloors[t]})</Text>
                <TouchableOpacity style={styles.deleteBtn} onPress={function() { removeTenant(t); }}>
                  <Text style={styles.deleteText}>Удалить</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          <View style={styles.addRow}>
            <TextInput style={styles.smallInput} placeholder="Новый магазин" value={newTenant} onChangeText={setNewTenant} />
            <TouchableOpacity style={styles.addBtn} onPress={addTenant}>
              <Text style={styles.addText}>+</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.sectionTitle}>Категории:</Text>
          {settings.categories.map(function(c) {
            return (
              <View key={c} style={styles.settingItem}>
                <Text style={styles.settingText}>{c}</Text>
                <TouchableOpacity style={styles.deleteBtn} onPress={function() { removeCategory(c); }}>
                  <Text style={styles.deleteText}>Удалить</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          <View style={styles.addRow}>
            <TextInput style={styles.smallInput} placeholder="Новая категория" value={newCategory} onChangeText={setNewCategory} />
            <TouchableOpacity style={styles.addBtn} onPress={addCategory}>
              <Text style={styles.addText}>+</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    );
  }

  // Экран фотоотчета для мастера
  if (screen === 'photo_report') {
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('master'); setPhotoRequestId(null); }}>
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Добавить фотоотчет</Text>
          <Text style={styles.subtitle}>Обязательное поле</Text>
          
          <TouchableOpacity style={styles.photoBtn} onPress={function() { 
            Alert.alert('Фото', 'Здесь будет камера. Для MVP используйте заглушку.');
            setPhotoReport('photo_placeholder.jpg');
          }}>
            {photoReport ? <Text style={styles.photoIcon}>✓</Text> : <Text style={styles.photoIcon}>📷</Text>}
            <Text style={styles.photoText}>{photoReport ? 'Фото добавлено' : 'Нажмите для добавления фото'}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.submitBtn} onPress={submitPhotoReport}>
            <Text style={styles.submitText}>ЗАВЕРШИТЬ РАБОТУ</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // Форма создания заявки
  if (screen === 'form') {
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('home'); }}>
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Новая заявка</Text>
          <View style={styles.field}>
            <Text style={styles.label}>Магазин:</Text>
            <View style={styles.options}>
              {settings.tenants.map(function(t) {
                return (
                  <TouchableOpacity key={t} style={[styles.opt, tenant === t && styles.optSel]} onPress={function() { setTenant(t); setFloor(settings.tenantFloors[t]); }}>
                    <Text style={[styles.optText, tenant === t && styles.optTextSel]}>{t}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Этаж (автоматически):</Text>
            <View style={styles.autoFloorBox}>
              <Text style={styles.autoFloorText}>{floor}</Text>
            </View>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Категория:</Text>
            <View style={styles.options}>
              {settings.categories.map(function(c) {
                return (
                  <TouchableOpacity key={c} style={[styles.opt, category === c && styles.optSel]} onPress={function() { setCategory(c); }}>
                    <Text style={[styles.optText, category === c && styles.optTextSel]}>{c}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Комментарий (нажми 🎤 на клавиатуре):</Text>
            <TextInput style={styles.textInput} placeholder="Опишите проблему..." multiline={true} numberOfLines={3} value={comment} onChangeText={setComment} />
          </View>
          <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit} disabled={isSubmitting}>
            {isSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitText}>СОХРАНИТЬ ЗАЯВКУ</Text>}
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // Список заявок для мастера
  if (screen === 'master') {
    var active = requests.filter(function(r) { return r.status === 'new' || r.status === 'in_progress'; });
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('home'); }}>
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Заявки ({active.length})</Text>
          {active.length === 0 ? <Text style={styles.empty}>Нет активных заявок</Text> : active.map(function(req) {
            return (
              <View key={req.id} style={styles.card}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTenant}>{req.tenant}</Text>
                  <Text style={[styles.cardStatus, req.status === 'new' ? styles.stNew : styles.stProg]}>
                    {req.status === 'new' ? 'Новая' : 'В работе'}
                  </Text>
                </View>
                <Text style={styles.cardCat}>{req.category} - {req.floor}</Text>
                {req.comment ? <Text style={styles.cardComment}>{req.comment}</Text> : null}
                <Text style={styles.cardDate}>{req.createdAt}</Text>
                <TouchableOpacity style={req.status === 'new' ? styles.takeBtn : styles.doneBtn} onPress={function() { req.status === 'new' ? handleTakeRequest(req.id) : handleCompleteRequest(req.id); }}>
                  <Text style={styles.btnText}>{req.status === 'new' ? 'ВЗЯТЬ В РАБОТУ' : 'ВЫПОЛНЕНО'}</Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      </ScrollView>
    );
  }

  // Сводка для директора
  if (screen === 'director') {
    var n = requests.filter(function(r) { return r.status === 'new'; }).length;
    var p = requests.filter(function(r) { return r.status === 'in_progress'; }).length;
    var d = requests.filter(function(r) { return r.status === 'done'; }).length;
    var unsynced = requests.filter(function(r) { return !r.synced; }).length;
    return (
      <ScrollView style={styles.container}>
        <View style={styles.content}>
          <TouchableOpacity style={styles.backBtn} onPress={function() { setScreen('home'); }}>
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Сводка</Text>
          {unsynced > 0 ? (
            <View style={styles.offBadge}>
              <Text style={styles.offText}>Ожидают отправки: {unsynced}</Text>
              <TouchableOpacity style={styles.syncBtn} onPress={simulateSyncAll}>
                <Text style={styles.syncBtnText}>Симулировать отправку</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.onBadge}><Text style={styles.onText}>Все синхронизированы</Text></View>
          )}
          <View style={styles.stats}>
            <View style={styles.statBox}><Text style={styles.statNum}>{requests.length}</Text><Text style={styles.statLbl}>Всего</Text></View>
            <View style={styles.statBox}><Text style={[styles.statNum, styles.cRed]}>{n}</Text><Text style={styles.statLbl}>Новых</Text></View>
            <View style={styles.statBox}><Text style={[styles.statNum, styles.cYel]}>{p}</Text><Text style={styles.statLbl}>В работе</Text></View>
            <View style={styles.statBox}><Text style={[styles.statNum, styles.cGrn]}>{d}</Text><Text style={styles.statLbl}>Выполнено</Text></View>
          </View>
          <Text style={styles.secTitle}>Последние заявки</Text>
          {requests.slice(0, 5).map(function(req) {
            return (
              <View key={req.id} style={styles.card}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTenant}>{req.tenant}</Text>
                  <Text style={[styles.cardStatus, req.status === 'new' ? styles.stNew : req.status === 'in_progress' ? styles.stProg : styles.stDone]}>
                    {req.status === 'new' ? 'Новая' : req.status === 'in_progress' ? 'В работе' : 'Выполнена'}
                  </Text>
                </View>
                <Text style={styles.cardCat}>{req.category} - {req.floor}</Text>
                {req.comment ? <Text style={styles.cardComment}>{req.comment}</Text> : null}
                {req.photoReport ? <Text style={styles.photoReportText}>📸 Фотоотчет: есть</Text> : null}
                <Text style={styles.cardDate}>{req.createdAt}</Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    );
  }

  // Главный экран
  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.logo}>МАКСИМУМ</Text>
        <Text style={styles.subtitle}>Операции</Text>
        <Text style={styles.desc}>Пилот: МВидео, Zolla, Максик</Text>
        <TouchableOpacity style={styles.mainBtn} onPress={function() { setScreen('form'); }}>
          <Text style={styles.mainBtnText}>Арендатор</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secBtn} onPress={function() { setScreen('master'); }}>
          <Text style={styles.secBtnText}>Мастер</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secBtn} onPress={function() { setScreen('director'); }}>
          <Text style={styles.secBtnText}>Директор</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.adminBtn} onPress={function() { setScreen('admin_login'); }}>
          <Text style={styles.adminBtnText}>Администратор</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 20, paddingTop: 50 },
  logo: { fontSize: 32, fontWeight: '900', color: '#1a1a2e', textAlign: 'center' },
  subtitle: { fontSize: 24, fontWeight: '800', color: '#ff5722', textAlign: 'center', marginBottom: 10 },
  desc: { fontSize: 16, color: '#666', textAlign: 'center', marginBottom: 20 },
  mainBtn: { backgroundColor: '#ff5722', borderRadius: 50, padding: 18, alignItems: 'center', marginBottom: 10 },
  mainBtnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  secBtn: { backgroundColor: '#f5f5f5', borderRadius: 50, padding: 18, alignItems: 'center', marginBottom: 10, borderWidth: 1, borderColor: '#e0e0e0' },
  secBtnText: { color: '#1a1a2e', fontSize: 18, fontWeight: '700' },
  adminBtn: { backgroundColor: '#1a1a2e', borderRadius: 50, padding: 18, alignItems: 'center', marginBottom: 10 },
  adminBtnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  backBtn: { marginBottom: 20 },
  backText: { fontSize: 16, color: '#ff5722', fontWeight: '600' },
  title: { fontSize: 24, fontWeight: '800', color: '#1a1a2e', marginBottom: 20 },
  subtitle: { fontSize: 14, color: '#666', marginBottom: 10 },
  field: { marginBottom: 15 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8, color: '#1a1a2e' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opt: { backgroundColor: '#f5f5f5', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: '#e0e0e0' },
  optSel: { backgroundColor: '#ff5722', borderColor: '#ff5722' },
  optText: { fontSize: 14, color: '#333' },
  optTextSel: { color: '#fff' },
  autoFloorBox: { backgroundColor: '#e8f5e9', padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#2e7d32' },
  autoFloorText: { fontSize: 16, color: '#2e7d32', fontWeight: '600' },
  textInput: { backgroundColor: '#f5f5f5', borderRadius: 8, padding: 12, fontSize: 16, borderWidth: 1, borderColor: '#e0e0e0', minHeight: 80 },
  smallInput: { backgroundColor: '#f5f5f5', borderRadius: 8, padding: 10, fontSize: 14, borderWidth: 1, borderColor: '#e0e0e0', flex: 1, marginRight: 10 },
  submitBtn: { backgroundColor: '#ff5722', borderRadius: 50, padding: 18, alignItems: 'center', marginTop: 20 },
  submitText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  empty: { fontSize: 16, color: '#999', textAlign: 'center', marginTop: 40 },
  card: { backgroundColor: '#f5f5f5', borderRadius: 12, padding: 15, marginBottom: 10 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  cardTenant: { fontSize: 16, fontWeight: '700', color: '#1a1a2e' },
  cardStatus: { fontSize: 14, fontWeight: '600' },
  stNew: { color: '#d32f2f' }, stProg: { color: '#f57c00' }, stDone: { color: '#2e7d32' },
  cardCat: { fontSize: 14, color: '#666', marginBottom: 5 },
  cardComment: { fontSize: 14, color: '#333', fontStyle: 'italic', marginBottom: 5, backgroundColor: '#fff', padding: 8, borderRadius: 6 },
  photoReportText: { fontSize: 14, color: '#2e7d32', fontWeight: '600', marginBottom: 5 },
  cardDate: { fontSize: 12, color: '#999', marginBottom: 10 },
  takeBtn: { backgroundColor: '#ff5722', borderRadius: 8, padding: 12, alignItems: 'center' },
  doneBtn: { backgroundColor: '#2e7d32', borderRadius: 8, padding: 12, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20 },
  statBox: { backgroundColor: '#f5f5f5', borderRadius: 12, padding: 15, minWidth: '47%', alignItems: 'center' },
  statNum: { fontSize: 28, fontWeight: '800', color: '#1a1a2e' },
  cRed: { color: '#d32f2f' }, cYel: { color: '#f57c00' }, cGrn: { color: '#2e7d32' },
  statLbl: { fontSize: 12, color: '#666', marginTop: 5 },
  offBadge: { backgroundColor: '#fff3e0', padding: 15, borderRadius: 8, marginBottom: 15, alignItems: 'center' },
  offText: { color: '#ff5722', fontSize: 14, fontWeight: '600', marginBottom: 10 },
  syncBtn: { backgroundColor: '#ff5722', paddingVertical: 8, paddingHorizontal: 16, borderRadius: 6 },
  syncBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  onBadge: { backgroundColor: '#e8f5e9', padding: 12, borderRadius: 8, marginBottom: 15, alignItems: 'center' },
  onText: { color: '#2e7d32', fontSize: 14, fontWeight: '600' },
  secTitle: { fontSize: 18, fontWeight: '700', color: '#1a1a2e', marginBottom: 15 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#1a1a2e', marginTop: 20, marginBottom: 10 },
  settingItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#f5f5f5', padding: 12, borderRadius: 8, marginBottom: 8 },
  settingText: { fontSize: 14, color: '#333' },
  deleteBtn: { backgroundColor: '#d32f2f', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 6 },
  deleteText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  addRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  addBtn: { backgroundColor: '#2e7d32', width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  addText: { color: '#fff', fontSize: 20, fontWeight: '700' },
  photoBtn: { backgroundColor: '#f5f5f5', borderRadius: 12, padding: 40, alignItems: 'center', marginBottom: 20, borderWidth: 2, borderColor: '#e0e0e0' },
  photoIcon: { fontSize: 50, marginBottom: 10 },
  photoText: { fontSize: 16, color: '#666' },
});
