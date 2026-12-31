// Bluetooth to the camera trainer. The page asks to connect, send and disconnect; this passes it everything the board
// says and every change in the connection. It keeps trying after a lost link until the page asks it to stop.
// The page's side of this is nativeLink in src/lib/camera/link.ts.
import CoreBluetooth
import UIKit
import WebKit

private let service = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
private let receive = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")     // we write here
private let send = CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E")        // the board notifies here

@MainActor
final class Trainer: NSObject, WKScriptMessageHandlerWithReply, @preconcurrency CBCentralManagerDelegate, @preconcurrency CBPeripheralDelegate {
    weak var web: WKWebView?
    private var central: CBCentralManager?
    private var board: CBPeripheral?
    private var toBoard: CBCharacteristic?
    private var wanted = false
    private var pending = Data()                 // bytes that do not yet make whole characters

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return (nil, "Not understood.") }
        switch type {
        case "connect":
            wanted = true
            UIApplication.shared.isIdleTimerDisabled = true          // the screen is the thing being watched
            if let central { centralManagerDidUpdateState(central) }
            else { central = CBCentralManager(delegate: self, queue: .main) }     // this is what asks for permission
        case "send":
            guard let board, let toBoard, let text = body["data"] as? String else { return (nil, "Not connected.") }
            board.writeValue(Data(text.utf8), for: toBoard, type: .withResponse)
        case "disconnect":
            stop()
        default:
            return (nil, "Not understood.")
        }
        return (true, nil)
    }

    private func stop() {
        wanted = false
        UIApplication.shared.isIdleTimerDisabled = false
        central?.stopScan()
        if let board { central?.cancelPeripheralConnection(board) }
        board = nil
        toBoard = nil
    }

    private func scan() {
        guard wanted, let central, central.state == .poweredOn else { return }
        central.scanForPeripherals(withServices: [service])
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard wanted else { return }
        switch central.state {
        case .poweredOn: if board == nil { scan() }
        case .unauthorized: tell(state: "closed", "Allow Bluetooth for 545 Coach in Settings, then connect again.")
        case .poweredOff: tell(state: "closed", "Turn Bluetooth on, then connect again.")
        case .unsupported: tell(state: "closed", "This device has no Bluetooth the trainer can use.")
        default: break
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        guard board == nil else { return }
        board = peripheral
        central.stopScan()
        central.connect(peripheral)
        // The board takes a new address every time it starts, so give up on this one if it does not answer.
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, self.wanted, self.board === peripheral, self.toBoard == nil else { return }
            central.cancelPeripheralConnection(peripheral)
            self.board = nil
            self.scan()
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.delegate = self
        peripheral.discoverServices([service])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        again(peripheral)
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        again(peripheral)
    }

    private func again(_ peripheral: CBPeripheral) {
        guard wanted, board === peripheral else { return }
        if toBoard != nil { tell(state: "lost") }
        board = nil
        toBoard = nil
        pending = Data()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            guard let self, self.board == nil else { return }
            self.scan()
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let found = peripheral.services?.first(where: { $0.uuid == service }) else {
            central?.cancelPeripheralConnection(peripheral)
            return
        }
        peripheral.discoverCharacteristics([send, receive], for: found)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor found: CBService, error: Error?) {
        guard let from = found.characteristics?.first(where: { $0.uuid == send }),
              found.characteristics?.contains(where: { $0.uuid == receive }) == true else {
            central?.cancelPeripheralConnection(peripheral)
            return
        }
        peripheral.setNotifyValue(true, for: from)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, characteristic.isNotifying,
              let to = characteristic.service?.characteristics?.first(where: { $0.uuid == receive }) else {
            central?.cancelPeripheralConnection(peripheral)
            return
        }
        toBoard = to
        tell(state: "connected")
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let data = characteristic.value else { return }
        pending.append(data)
        if let text = String(data: pending, encoding: .utf8) {
            pending = Data()
            tell(["type": "text", "text": text])
        } else if pending.count > 64 {
            pending = Data()
        }
    }

    private func tell(state: String, _ message: String? = nil) {
        var event = ["type": "state", "state": state]
        if let message { event["message"] = message }
        tell(event)
    }

    private func tell(_ event: [String: String]) {
        web?.callAsyncJavaScript("window.trainerNative?.(event)", arguments: ["event": event], in: nil, in: .page, completionHandler: nil)
    }
}
