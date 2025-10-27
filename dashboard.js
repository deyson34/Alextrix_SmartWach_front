/**
 * ALEXTRIX HealthConnect Dashboard (multi-dispositivo)
 * - Muestra 3 dispositivos en la parte superior (1 real conectado al backend + 2 simulados)
 * - Permite seleccionar un dispositivo y ver sus métricas en la parte inferior
 */

class HealthConnectDashboard {
    constructor() {
        this.socket = null;
        this.apiBaseUrl = window.APP_CONFIG?.API_BASE_URL || 'http://127.0.0.1:8000/api';
        this.wsUrl = window.APP_CONFIG?.WS_URL || 'ws://127.0.0.1:8000/ws/datos';
        this.map = null;
        this.marker = null;
        this.mapInitialized = false;
        this.isConnected = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;

        // Devices: user123 (real/back), user456 (simulado), user789 (simulado)
        this.devices = {
            user123: this._createDevice('user123', 'Dispositivo 1', true),
            user456: this._createDevice('user456', 'Dispositivo 2', false),
            user789: this._createDevice('user789', 'Dispositivo 3', false)
        };

        // Dispositivo seleccionado por defecto (mostrar datos en sección inferior)
        this.selectedDeviceId = 'user123';

        this.simulationTimers = {};

        this.init();
    }

    // Formatea el valor de SpO2 para mostrar (redondeado a entero)
    formatSpo2(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return '--';
        return Math.round(n);
    }

    _createDevice(id, label, isReal = false) {
        return {
            id,
            label,
            isReal,
            connected: isReal ? false : true, // simulados start connected
            data: {
                frecuenciaCardiaca: null,
                spo2: null,
                gps: null,
                lastUpdate: null
            },
            history: []
        };
    }

    init() {
        this.renderDeviceCards();
        this.setupWebSocket();
        this.initMap();
        this.loadHistoricalData();
        this.setupEventListeners();
        this.fetchLastRecord();

        // Iniciar simulaciones para los dispositivos simulados
        this.startSimulations();

        // Actualizar datos históricos cada 30 segundos
        setInterval(() => this.loadHistoricalData(), 30000);
        // Mostrar inicialmente el dispositivo seleccionado
        setTimeout(() => this.refreshSelectedDeviceView(), 300);
    }

    renderDeviceCards() {
        const container = document.getElementById('devicesRow');
        if (!container) return;

        container.innerHTML = Object.values(this.devices).map(dev => {
            // calcular estado del dispositivo (normal, warning, critical, disconnected)
            const state = this._computeDeviceState(dev);
            const stateClass = `status-${state}`;
            const iconClass = dev.connected ? 'fas fa-check' : 'fas fa-circle';
            const iconColor = dev.connected ? '#ffffff' : '#ef4444';
            const iconContainerClass = dev.connected ? 'device-icon connected' : 'device-icon disconnected';
            return `
            <div class="device-card ${stateClass}" data-device-id="${dev.id}" id="device-${dev.id}">
                <div class="device-header">
                    <div>
                        <div class="device-title">${dev.id}</div>
                        <div class="device-subtitle">${dev.label}</div>
                    </div>
                    <div class="${iconContainerClass}"><i id="${dev.id}-icon" class="${iconClass}" style="color: ${iconColor}"></i></div>
                </div>
                <div class="device-metrics">
                    <div class="metric"><i class="fas fa-heartbeat"></i><div class="metric-val bpm" id="${dev.id}-bpm">--</div></div>
                    <div class="metric"><i class="fas fa-tint"></i><div class="metric-val spo2" id="${dev.id}-spo2">--</div></div>
                </div>
                <div class="device-last" id="${dev.id}-last">Última: --</div>
                <div class="device-status-pill ${dev.connected ? 'connected' : 'disconnected'}" id="${dev.id}-status">${dev.connected ? 'Conectado' : 'Desconectado'}</div>
            </div>
        `}).join('');

        // Marcar activo el seleccionado
        this._markActiveCard(this.selectedDeviceId);
    }

    _markActiveCard(deviceId) {
        Object.keys(this.devices).forEach(id => {
            const el = document.getElementById(`device-${id}`);
            if (el) el.classList.toggle('active', id === deviceId);
        });
    }

    setupWebSocket() {
        try {
            this.socket = new WebSocket(this.wsUrl);

            this.socket.onopen = () => {
                console.log('WebSocket conectado');
                this.updateConnectionStatus(true);
                this.reconnectAttempts = 0;
                // Marcar el dispositivo real (user123) como conectado cuando la conexión WS se abra
                if (this.devices['user123']) {
                    this.devices['user123'].connected = true;
                    this._updateDeviceCardUI('user123');
                }
            };

            this.socket.onmessage = (event) => {
                try {
                        // Log raw incoming frame for debugging
                        console.debug('[WS] raw event.data:', event.data);
                        const data = JSON.parse(event.data);
                        // Determinar el deviceId de forma robusta
                        const deviceId = this._determineDeviceId(data);
                        console.debug('[WS] parsed -> deviceId:', deviceId, 'payload:', data);
                        this.handleIncomingData(deviceId, data);
                } catch (error) {
                    console.error('Error parsing WebSocket data:', error);
                }
            };

            this.socket.onclose = () => {
                console.log('WebSocket desconectado');
                this.updateConnectionStatus(false);
                this.reconnect();
                // Marcar dispositivo real como desconectado
                if (this.devices['user123']) {
                    this.devices['user123'].connected = false;
                    this._updateDeviceCardUI('user123');
                }
            };

            this.socket.onerror = (error) => {
                console.error('WebSocket error:', error);
                this.updateConnectionStatus(false);
                if (this.devices['user123']) {
                    this.devices['user123'].connected = false;
                    this._updateDeviceCardUI('user123');
                }
            };
        } catch (error) {
            console.error('Error setting up WebSocket:', error);
            this.updateConnectionStatus(false);
        }
    }

    reconnect() {
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            console.log(`Intentando reconectar... (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
            setTimeout(() => this.setupWebSocket(), 3000);
        } else {
            console.error('Máximo número de intentos de reconexión alcanzado');
        }
    }

    updateConnectionStatus(connected) {
        this.isConnected = connected;
        const statusElement = document.getElementById('connectionStatus');
        const statusText = document.getElementById('connectionText');
        const indicator = statusElement.querySelector('.status-indicator');

        if (connected) {
            statusElement.className = 'connection-status connected';
            statusText.textContent = 'Conectado';
            indicator.className = 'fas fa-circle status-indicator connected';
        } else {
            statusElement.className = 'connection-status disconnected';
            statusText.textContent = 'Desconectado';
            indicator.className = 'fas fa-circle status-indicator disconnected';
        }
    }

    /**
     * Manejar datos entrantes para un dispositivo específico
     */
    handleIncomingData(deviceId, payload) {
        if (!this.devices[deviceId]) {
            // Si el servidor envía otro id, crear entrada dinámica (fallback)
            this.devices[deviceId] = this._createDevice(deviceId, 'Dispositivo', true);
            this.renderDeviceCards();
        }

        const dev = this.devices[deviceId];

        // Normalizar campos provenientes del backend
        const data = {
            frecuenciaCardiaca: payload.frecuenciaCardiaca ?? payload.bpm ?? payload.frecuencia ?? null,
            spo2: payload.spo2 ?? payload.SpO2 ?? null,
            // temperature omitted intentionally
            gps: payload.gps ?? payload.location ?? null,
            timestamp: payload.timestamp ?? new Date().toISOString()
        };

        dev.connected = true;
        dev.data = { ...dev.data, ...data, lastUpdate: Date.now() };
        dev.history.push({ ...data, ts: Date.now() });

        // Mantener historia razonable
        if (dev.history.length > 200) dev.history.shift();

        // Actualizar tarjeta superior (valores visibles en las cards)
        this._updateDeviceCardUI(deviceId);

    // actualizar elemento de última actualización si existe
    const lastEl = document.getElementById(`${deviceId}-last`);
    if (lastEl) lastEl.textContent = 'Última: ' + new Date().toLocaleTimeString();

            // AUTO-FOLLOW (Opción A): si el dispositivo es real, actualizar siempre la sección inferior
            // Esto asegura que los datos del dispositivo real (p.ej. user123) se muestren en tiempo real
            // Debug: mostrar lo que vamos a empujar a métricas y charts
            console.debug(`[INCOMING] device=${deviceId} isReal=${dev.isReal} bpm=${data.frecuenciaCardiaca} spo2=${data.spo2} gps=${JSON.stringify(data.gps)}`);

            if (dev.isReal) {
                this.updateMetrics(dev.data);
                this.updateMap(dev.data.gps);
                // También alimentar los gráficos
                if (window.heartRateChart && data.frecuenciaCardiaca !== null) {
                    console.debug(`[PUSH-CHART] heartRateChart exists, pushing ${data.frecuenciaCardiaca}`);
                    this.updateChart(window.heartRateChart, data.frecuenciaCardiaca);
                    console.debug('[PUSH-CHART] heartRate last points:', window.heartRateChart.data.datasets[0].data.slice(-5));
                }
                if (window.spo2Chart && data.spo2 !== null) {
                    console.debug(`[PUSH-CHART] spo2Chart exists, pushing ${data.spo2}`);
                    this.updateChart(window.spo2Chart, data.spo2);
                    console.debug('[PUSH-CHART] spo2 last points:', window.spo2Chart.data.datasets[0].data.slice(-5));
                }
            } else {
                // Si no es real, mantener la lógica por selección (si el usuario tiene ese dispositivo seleccionado)
                if (this.selectedDeviceId === deviceId) {
                    this.updateMetrics(dev.data);
                    this.updateMap(dev.data.gps);
                    if (window.heartRateChart && data.frecuenciaCardiaca !== null) {
                        console.debug(`[PUSH-CHART] (selected) heartRateChart pushing ${data.frecuenciaCardiaca}`);
                        this.updateChart(window.heartRateChart, data.frecuenciaCardiaca);
                        console.debug('[PUSH-CHART] heartRate last points:', window.heartRateChart.data.datasets[0].data.slice(-5));
                    }
                    if (window.spo2Chart && data.spo2 !== null) {
                        console.debug(`[PUSH-CHART] (selected) spo2Chart pushing ${data.spo2}`);
                        this.updateChart(window.spo2Chart, data.spo2);
                        console.debug('[PUSH-CHART] spo2 last points:', window.spo2Chart.data.datasets[0].data.slice(-5));
                    }
                }
            }
    }

    _updateDeviceCardUI(deviceId) {
        const dev = this.devices[deviceId];
    const bpmEl = document.getElementById(`${deviceId}-bpm`);
    const spo2El = document.getElementById(`${deviceId}-spo2`);
        const statusPill = document.getElementById(`${deviceId}-status`);
        const iconEl = document.getElementById(`${deviceId}-icon`);
        const cardEl = document.getElementById(`device-${deviceId}`);

    if (bpmEl) bpmEl.textContent = dev.data.frecuenciaCardiaca ?? '--';
    if (spo2El) spo2El.textContent = dev.data.spo2 != null ? this.formatSpo2(dev.data.spo2) : '--';
    // temperature removed
        if (statusPill) {
            statusPill.textContent = dev.connected ? 'Conectado' : 'Desconectado';
            statusPill.className = `device-status-pill ${dev.connected ? 'connected' : 'disconnected'}`;
        }
        if (iconEl) {
            iconEl.style.color = dev.connected ? '#ffffff' : '#ef4444';
        }
        // actualizar clase de estado de la tarjeta
        if (cardEl) {
            // remover clases status-*
            const classes = cardEl.className.split(' ').filter(c => !c.startsWith('status-'));
            const newState = this._computeDeviceState(dev);
            classes.push(`status-${newState}`);
            cardEl.className = classes.join(' ');
        }
    }

    // Determina el estado visual del dispositivo según sus métricas y conexión
    _computeDeviceState(dev) {
        if (!dev.connected) return 'disconnected';
        const bpm = Number(dev.data.frecuenciaCardiaca);
        const spo2 = Number(dev.data.spo2);
        // crítico: oxigenación muy baja o frecuencia extremadamente alta
        if ((Number.isFinite(spo2) && spo2 < 93) || (Number.isFinite(bpm) && bpm > 130)) return 'critical';
        // atención/warning: spo2 moderada o bpm fuera de rango normal
        if ((Number.isFinite(spo2) && spo2 < 97) || (Number.isFinite(bpm) && (bpm > 100 || bpm < 60))) return 'warning';
        // en caso contrario, normal
        return 'normal';
    }

    // Intenta extraer un device id del payload de forma robusta
    _determineDeviceId(payload) {
        if (!payload || typeof payload !== 'object') return 'user123';
        // campos comunes
        const possibleFields = ['deviceId','idUsuario','usuario','user','id','userId','username','uid','device','device_id','id_user'];
        for (const f of possibleFields) {
            if (payload[f]) {
                // si el campo es objeto, intentar obtener identificador string
                const v = payload[f];
                if (typeof v === 'string') return v;
                if (typeof v === 'number') return String(v);
                if (v && typeof v === 'object') {
                    // buscar propiedades comunes
                    for (const sub of ['id','user','usuario','username']) {
                        if (v[sub]) return String(v[sub]);
                    }
                }
            }
        }

        // si el payload contiene algún valor que coincida con un device id conocido
        try {
            const flatValues = JSON.stringify(payload);
            for (const id of Object.keys(this.devices)) {
                if (flatValues.includes(id)) return id;
            }

            // además, intentar emparejar por la porción numérica del id (p.ej. '123' -> 'user123')
            const foundNumbers = (flatValues.match(/\d+/g) || []).map(n => n.toString());
            if (foundNumbers.length) {
                for (const id of Object.keys(this.devices)) {
                    const m = id.match(/(\d+)/);
                    if (m && foundNumbers.includes(m[1])) return id;
                }
            }
        } catch (e) {
            // ignore
        }

        // último recurso: usar user123 (el dispositivo real por defecto)
        console.warn('No se pudo determinar deviceId del payload, usando fallback user123. Payload:', payload);
        return 'user123';
    }

    // Simulaciones para los dispositivos que no son reales
    startSimulations() {
        Object.values(this.devices).forEach(dev => {
            if (!dev.isReal) this._startSimForDevice(dev.id);
        });
    }

    _startSimForDevice(deviceId) {
        if (this.simulationTimers[deviceId]) return;

        this.simulationTimers[deviceId] = setInterval(() => {
            const bpm = Math.floor(50 + Math.random() * 70); // 50-120
            const spo2 = +(92 + Math.random() * 8).toFixed(1); // 92.0-100.0
            const gps = { lat: -16.3989 + (Math.random() - 0.5) * 0.02, lon: -71.537 + (Math.random() - 0.5) * 0.02 };

            this.handleIncomingData(deviceId, {
                frecuenciaCardiaca: bpm,
                spo2: spo2,
                gps: gps,
                timestamp: new Date().toISOString()
            });
        }, 2500 + Math.random() * 2500);
    }

    stopSimulations() {
        Object.keys(this.simulationTimers).forEach(k => { clearInterval(this.simulationTimers[k]); delete this.simulationTimers[k]; });
    }

    updateMetrics(data) {
        // Actualizar frecuencia cardíaca
        this.updateHeartRate(data.frecuenciaCardiaca);
        // Actualizar SpO2
        this.updateSpo2(data.spo2);
        // Actualizar ubicación
        this.updateLocation(data.gps);
    }

    updateHeartRate(bpm) {
        const valueElement = document.getElementById('heartRateValue');
        const statusElement = document.getElementById('heartRateStatus');
        const cardElement = document.getElementById('heartRateCard');

        if (valueElement) valueElement.textContent = bpm ?? '--';

        let status = 'Normal';
        let statusClass = 'normal';

        if (bpm) {
            if (bpm > 130) { status = 'Alerta de Estrés'; statusClass = 'critical'; this.showAlert('⚠️ Estrés alto: ' + bpm + ' BPM', 'danger'); }
            else if (bpm > 100) { status = 'Elevado'; statusClass = 'warning'; }
            else if (bpm < 60) { status = 'Bajo'; statusClass = 'warning'; }
        }

        if (statusElement) { statusElement.textContent = status; statusElement.className = `metric-status ${statusClass}`; }
        if (cardElement) cardElement.className = `metric-card heart-rate ${statusClass}`;
    }

    updateSpo2(spo2) {
        const valueElement = document.getElementById('spo2Value');
        const statusElement = document.getElementById('spo2Status');
        const cardElement = document.getElementById('spo2Card');

        if (valueElement) valueElement.textContent = spo2 != null ? this.formatSpo2(spo2) : '--';

        let status = 'Normal';
        let statusClass = 'normal';
        if (spo2) {
            if (spo2 < 93) { status = 'Oxigenación Baja'; statusClass = 'critical'; this.showAlert('❗ Oxigenación baja: ' + spo2 + '%', 'danger'); }
            else if (spo2 < 97) { status = 'Moderada'; statusClass = 'warning'; }
        }

        if (statusElement) { statusElement.textContent = status; statusElement.className = `metric-status ${statusClass}`; }
        if (cardElement) cardElement.className = `metric-card spo2 ${statusClass}`;
    }

    // Temperature handling removed — devices do not provide temperature

    updateLocation(gps) {
        const latElement = document.getElementById('latitudeValue');
        const lonElement = document.getElementById('longitudeValue');
        const statusElement = document.getElementById('locationStatus');

        if (latElement && lonElement) {
            latElement.textContent = gps && gps.lat ? gps.lat.toFixed(6) : '--';
            lonElement.textContent = gps && gps.lon ? gps.lon.toFixed(6) : '--';

            if (statusElement) {
                statusElement.textContent = gps && gps.lat && gps.lon ? 'Ubicado' : 'Desconocida';
                statusElement.className = `metric-status ${gps && gps.lat && gps.lon ? 'normal' : 'warning'}`;
            }
        }
    }

    updateMap(gps) {
        if (this.map && gps && gps.lat && gps.lon) {
            const latLng = [gps.lat, gps.lon];
            if (this.marker) {
                this.marker.setLatLng(latLng);
                this.map.panTo(latLng);
            } else {
                const customIcon = L.divIcon({ className: 'custom-marker', html: '<i class="fas fa-map-marker-alt" style="font-size: 32px; color: #10b981;"></i>', iconSize: [32,32], iconAnchor: [16,32] });
                this.marker = L.marker(latLng, { icon: customIcon }).addTo(this.map);
                this.map.setView(latLng, 15);
            }
            this.marker.bindPopup(`<div style="font-family: 'Poppins', sans-serif; padding: 8px;"><strong style="color: #10b981; font-size: 14px;">📍 Ubicación Actual</strong><br><br><strong>Latitud:</strong> ${gps.lat.toFixed(6)}<br><strong>Longitud:</strong> ${gps.lon.toFixed(6)}<br><strong>Actualizado:</strong> ${new Date().toLocaleTimeString()}</div>`);
            if (!this.mapInitialized) { this.marker.openPopup(); this.mapInitialized = true; }
        }
    }

    initMap() {
        const centerLat = -16.3989;
        const centerLon = -71.537;
        this.map = L.map('map').setView([centerLat, centerLon], 14);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(this.map);
    }

    updateChart(chart, value) {
        if (chart && value !== null && value !== undefined) {
            const now = new Date();
            const timeLabel = now.toLocaleTimeString();
            chart.data.labels.push(timeLabel);
            chart.data.datasets[0].data.push(value);
            if (chart.data.labels.length > 20) { chart.data.labels.shift(); chart.data.datasets[0].data.shift(); }
            chart.update('none');
        }
    }

    showAlert(message, type = 'warning') {
        const alertBanner = document.getElementById('alertBanner');
        const alertMessage = document.getElementById('alertMessage');
        if (alertBanner && alertMessage) {
            alertMessage.textContent = message;
            alertBanner.className = `alert-banner ${type}`;
            alertBanner.style.display = 'block';
            setTimeout(() => { this.closeAlert(); }, 5000);
            this.playAlertSound();
        }
    }

    closeAlert() { const alertBanner = document.getElementById('alertBanner'); if (alertBanner) alertBanner.style.display = 'none'; }

    playAlertSound() {
        try {
            const audioContext = new (window.AudioContext || window.webkitAudioContext)();
            const oscillator = audioContext.createOscillator();
            const gainNode = audioContext.createGain();
            oscillator.connect(gainNode); gainNode.connect(audioContext.destination);
            oscillator.frequency.setValueAtTime(800, audioContext.currentTime);
            gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
            gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);
            oscillator.start(); oscillator.stop(audioContext.currentTime + 0.5);
        } catch (error) { console.log('No se pudo reproducir el sonido de alerta:', error); }
    }

    async fetchLastRecord() {
        try {
            const response = await fetch(`${this.apiBaseUrl}/sensores/ultimo`);
            if (response.ok) {
                const data = await response.json();
                // Assign last record to the real device (user123) so the card shows initial state
                if (this.devices['user123']) {
                    const dev = this.devices['user123'];
                    dev.data.frecuenciaCardiaca = data.frecuenciaCardiaca ?? data.bpm ?? dev.data.frecuenciaCardiaca;
                    dev.data.spo2 = data.spo2 ?? dev.data.spo2;
                    dev.data.gps = data.gps ?? dev.data.gps;
                    dev.connected = true;
                    dev.history.push({ ...dev.data, ts: Date.now() });
                    this._updateDeviceCardUI('user123');
                    // If selected, update lower view
                    if (this.selectedDeviceId === 'user123') {
                        this.updateMetrics(dev.data);
                        this.updateMap(dev.data.gps);
                    }
                } else {
                    this.updateMetrics(data);
                }
            }
        } catch (error) {
            console.error('Error fetching last record:', error);
        }
    }

    async loadHistoricalData() {
        try {
            const response = await fetch(`${this.apiBaseUrl}/sensores`);
            if (response.ok) {
                const data = await response.json();
                this.updateHistoricalTable(data);
            }
        } catch (error) {
            console.error('Error loading historical data:', error);
        }
    }

    updateHistoricalTable(data) {
        const tbody = document.getElementById('historicalData');
        if (!tbody || !Array.isArray(data)) return;

        // Mostrar solo los últimos 10 registros
        const lastRecords = data.slice(-10).reverse();
        
        if (lastRecords.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="no-data">No hay datos disponibles</td></tr>';
            return;
        }
        tbody.innerHTML = lastRecords.map(record => `
            <tr>
                <td>${record.idUsuario || '--'}</td>
                <td>${record.frecuenciaCardiaca || '--'}</td>
                <td>${record.spo2 != null ? Math.round(record.spo2) : '--'}</td>
                <td>${record.gps ? record.gps.lat.toFixed(4) : '--'}</td>
                <td>${record.gps ? record.gps.lon.toFixed(4) : '--'}</td>
                <td>${record.timestamp ? new Date(record.timestamp).toLocaleString() : '--'}</td>
            </tr>
        `).join('');
    }

    setupEventListeners() {
        // Listener para cerrar alertas
        window.closeAlert = () => this.closeAlert();
        
        // Listener para errores globales
        window.addEventListener('error', (event) => {
            console.error('Error global:', event.error);
        });
        
        // Click en tarjetas de dispositivo (delegation)
        document.addEventListener('click', (e) => {
            const card = e.target.closest && e.target.closest('.device-card');
            if (card && card.dataset && card.dataset.deviceId) {
                const deviceId = card.dataset.deviceId;
                this.selectedDeviceId = deviceId;
                this._markActiveCard(deviceId);
                // Refrescar vista inferior con datos del dispositivo seleccionado
                this.refreshSelectedDeviceView();
            }
        });
    }

    // Refrescar la vista inferior (métricas y gráficos) usando el dispositivo seleccionado
    refreshSelectedDeviceView() {
        const dev = this.devices[this.selectedDeviceId];
        if (!dev) return;

        // Actualizar métricas numéricas
        this.updateMetrics(dev.data);

        // Actualizar mapa
        this.updateMap(dev.data.gps);

        // Resetear y cargar historia en gráficos (mantener hasta 20 puntos)
        try {
            const points = dev.history.slice(-20);

            if (window.heartRateChart) {
                // Crear pares (label, value) y filtrar solo los puntos con valor válido
                const hrPoints = points
                    .map(p => ({ label: new Date(p.ts).toLocaleTimeString(), value: p.frecuenciaCardiaca ?? null }))
                    .filter(pt => pt.value !== null && pt.value !== undefined);
                window.heartRateChart.data.labels = hrPoints.map(p => p.label);
                window.heartRateChart.data.datasets[0].data = hrPoints.map(p => p.value);
                window.heartRateChart.update();
            }

            if (window.spo2Chart) {
                const spo2Points = points
                    .map(p => ({ label: new Date(p.ts).toLocaleTimeString(), value: p.spo2 ?? null }))
                    .filter(pt => pt.value !== null && pt.value !== undefined);
                window.spo2Chart.data.labels = spo2Points.map(p => p.label);
                window.spo2Chart.data.datasets[0].data = spo2Points.map(p => p.value);
                window.spo2Chart.update();
            }

            // temperature chart removed
        } catch (err) {
            console.error('Error al refrescar gráficos del dispositivo seleccionado:', err);
        }
    }
}

// Función global para cerrar alertas (usada desde HTML)
function closeAlert() {
    if (window.dashboard) {
        window.dashboard.closeAlert();
    }
}

// Inicializar dashboard cuando el DOM esté listo
document.addEventListener('DOMContentLoaded', () => {
    window.dashboard = new HealthConnectDashboard();
});
