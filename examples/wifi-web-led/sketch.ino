// Virtual Wi-Fi: scan, join, serve an LED page
void setup() {
  pinMode(2, OUTPUT);
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}
void loop() {
  Serial.print("RSSI ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
  digitalWrite(2, HIGH);
  delay(800);
  digitalWrite(2, LOW);
  delay(800);
}
