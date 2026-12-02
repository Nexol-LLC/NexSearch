# Подключение NexSearch через remote.nexsearch.ru

Офисный Ubuntu хранит базу и устанавливает исходящее соединение со шлюзом. Шлюз передаёт зашифрованный трафик приложения. Корневой домен `nexsearch.ru` можно оставить для сайта. Для шлюза нужен VPS с доступом по SSH и публичным IPv4.

## 1. Настроить новый VPS

1. Создать DNS-запись типа **A**. Имя `remote`, значение — публичный IPv4 VPS. Включить прямой DNS без веб-прокси. Запись AAAA добавлять только после настройки и проверки IPv6.
2. Разрешить входящие TCP 443 и 7000 в сетевых правилах VPS и его межсетевом экране. Сохранить административный SSH. Выделить для шлюза отдельный адрес, если 443 уже занят другим сервисом.
3. Перенести на VPS каталог `gateway` из закрытого комплекта. Ограничить доступ к нему учётной записью оператора.

```bash
cd ~/nexsearch-tunnel/gateway
python3 install.py --role gateway --bundle .
sudo python3 install.py --role gateway --bundle . --archive ./frp_0.71.1_linux_amd64.tar.gz --install
sudo systemctl status nexsearch-tunnel-gateway --no-pager
```

Для ARM64 пропустить `--archive`, чтобы установщик скачал и проверил подходящий файл. Порт 7000 используется офисным коннектором с клиентским сертификатом и токеном.

## 2. Обновить NexSearch и подключить офис

Подготовить подписанный патч через workflow **NexSearch patch**. После проверки опубликовать его в ветках `host` и `employe`. В офисе можно дождаться ежедневной проверки в 10:00 МСК или запустить её сразу.

```bash
sudo systemctl start --no-block nexsearch-update.service
sudo journalctl -u nexsearch-update.service -n 40 --no-pager
cat /opt/nexsearch/current/package-info.json
sudo systemctl is-active nexsearch
```

После успешного запуска NexSearch обновлятор сам проверяет подпись вложенного комплекта, расшифровывает его с помощью ключа офиса и запускает туннель. Если на хосте был старый туннель, переключение выполняется с проверкой нового адреса и возможностью восстановления старой службы. При ошибке основная программа продолжает работать в локальной сети. Таймер повторяет подключение каждые пять минут.

```bash
sudo systemctl status nexsearch-tunnel-office --no-pager
sudo journalctl -u nexsearch-update-retry.service -n 40 --no-pager
sudo python3 -c 'from pathlib import Path; import json; print(json.loads(Path("/var/lib/nexsearch-updates/status.json").read_text()).get("office_tunnel", {}))'
```

Статус `connected` означает, что офисный хост подтвердил доступ через публичный адрес с проверкой сертификата и идентификатора NexSearch. Для старого установленного пакета остаётся доступен ручной запуск `sudo /opt/nexsearch/venv/bin/python /opt/nexsearch/current/ubuntu/tunnel/install-from-cache.py --replace-tunnel`.

## 3. Проверить подключение сотрудников

С компьютера вне офисной сети выполнить:

```bash
python3 ubuntu/tunnel/check.py --profile deployment/internet-access.json
```

После успешной проверки сотрудник, подключённый к офису, нажимает **Обновить**. Для установки из дома доступен подписанный пакет из релиза. В **Настройки → Хост** выбрать **Через интернет**, войти в личную учётную запись и открыть существующую задачу или клиента. Режим **Автоматически** подходит для ежедневной работы в офисе и дома.

Журналы туннеля доступны через `journalctl -u nexsearch-tunnel-gateway` на VPS и `journalctl -u nexsearch-tunnel-office` в офисе.
