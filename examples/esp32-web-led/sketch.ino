// ESP32-class: 3.3 V logic, virtual Wi-Fi
void setup() {
  pinMode(2, OUTPUT);
  Serial.begin(115200);
  WiFi.begin("vhdlcodes-lab", "password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(WiFi.localIP());
}
void loop() {
  digitalWrite(2, HIGH);
  delay(400);
  digitalWrite(2, LOW);
  delay(400);
}
