// 2.4 GHz antenna bench: radio on, watch RSSI in the wireless panel.
void setup() {
  Serial.begin(115200);
  Serial.println("IFA antenna + L/C match: try removing the match parts");
}
void loop() { delay(1000); }
