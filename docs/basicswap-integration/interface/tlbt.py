# -*- coding: utf-8 -*-
"""
TalonBit (TLBT) interface blueprint for BasicSwap DEX (v0.19.6 conventions).
Status: Ready to submit to basicswap/basicswap.

Chain parameters:
  - Ticker: TLBT
  - Decimals: 8 (COIN = 100_000_000)
  - Max supply: 21,000,000 TLBT
  - P2PKH version byte: 0x35 (prefix 'N')
  - P2SH version byte:  0x3f (prefix 'S')
  - WIF version byte:   0xb3 (prefix 'T')
  - JSON-RPC endpoint:  POST /api/rpc (default port 3456)
  - Timelocks:          OP_CHECKLOCKTIMEVERIFY (0xb1), OP_CHECKSEQUENCEVERIFY (0xb2)
"""

from enum import IntEnum
from typing import Any, Dict, List, Optional

# In BasicSwap v0.19.6:
#   1) Register enum value in basicswap/chainparams.py -> class Coins(IntEnum):
#        TLBT = 22  # next available unused integer ID
#   2) Register tlbt_params in basicswap/chainparams.py -> chainparams[Coins.TLBT] = tlbt_params
#   3) Register TLBTInterface in basicswap/interface/__init__.py

TLBT_COIN_PARAMS: Dict[str, Any] = {
    "name": "talonbit",
    "ticker": "TLBT",
    "message_magic": "TalonBit Signed Message:\n",
    "blocks_target": 2,
    "decimal_places": 8,
    "mainnet": {
        "rpcport": 3456,
        "port": 18444,
        "pubkey_address": 0x35,   # 'N'
        "script_address": 0x3F,   # 'S'
        "key_prefix": 0xB3,       # 'T' (WIF)
        "min_amount": 1000,
        "max_amount": 21_000_000 * 100_000_000,
    },
    "testnet": {
        "rpcport": 13456,
        "port": 18444,
        "pubkey_address": 0x35,
        "script_address": 0x3F,
        "key_prefix": 0xB3,
        "min_amount": 1000,
        "max_amount": 21_000_000 * 100_000_000,
    },
}

TLBT_CONFIG_SNIPPET: Dict[str, Any] = {
    "talonbit": {
        "rpcport": 3456,
        "rpchost": "127.0.0.1",
        "rpcpath": "/api/rpc",
        "rpcauth": "TLBT_RPC_USER:TLBT_RPC_PASS",
        "blocks_confirmed": 6,
        "use_csv": True,
        "use_cltv": True,
        "use_segwit": False,
    }
}


class CoinIdPlaceholder(IntEnum):
    TLBT = 22


class TLBTInterface:
    """
    BasicSwap v0.19.6 CoinInterface blueprint for TalonBit (TLBT).
    When submitting upstream to basicswap/basicswap, inherit from
    basicswap.interface.base.CoinInterface (or the UTXO RPC base class).
    """

    COIN: int = 100_000_000
    P2PKH_VERSION: int = 0x35
    P2SH_VERSION: int = 0x3F
    WIF_VERSION: int = 0xB3

    def __init__(self, coin_settings: Dict[str, Any], network: str = "mainnet", swap_client: Any = None):
        self.coin_settings = coin_settings
        self.network = network
        self.swap_client = swap_client
        self._rpc_host = coin_settings.get("rpchost", "127.0.0.1")
        self._rpc_port = int(coin_settings.get("rpcport", 3456))
        self._rpc_path = coin_settings.get("rpcpath", "/api/rpc")

    @staticmethod
    def coin_type() -> IntEnum:
        return CoinIdPlaceholder.TLBT

    @staticmethod
    def ticker() -> str:
        return "TLBT"

    @staticmethod
    def max_money() -> int:
        return 21_000_000 * TLBTInterface.COIN

    @staticmethod
    def est_lock_tx_vsize() -> int:
        return 225

    @staticmethod
    def est_tx_input_vsize() -> int:
        return 148

    def supports_p2sh(self) -> bool:
        return True

    def supports_cltv(self) -> bool:
        return True

    def supports_csv(self) -> bool:
        return True

    def rpc_methods_map(self) -> Dict[str, str]:
        return {
            "getblockchaininfo": "getblockchaininfo",
            "getblockcount": "getblockcount",
            "getbestblockhash": "getbestblockhash",
            "getblockhash": "getblockhash",
            "getblock": "getblock",
            "getrawtransaction": "getrawtransaction",
            "gettxout": "gettxout",
            "getnewaddress": "getnewaddress",
            "validateaddress": "validateaddress",
            "getbalance": "getbalance",
            "getunconfirmedbalance": "getunconfirmedbalance",
            "listunspent": "listunspent",
            "listtransactions": "listtransactions",
            "gettransaction": "gettransaction",
            "sendtoaddress": "sendtoaddress",
            "sendmany": "sendmany",
            "createrawtransaction": "createrawtransaction",
            "decoderawtransaction": "decoderawtransaction",
            "decodescript": "decodescript",
            "signrawtransaction": "signrawtransaction",
            "signrawtransactionwithkey": "signrawtransactionwithkey",
            "sendrawtransaction": "sendrawtransaction",
        }

    def build_htlc_script_spec(
        self,
        secret_hash_hex: str,
        recipient_pubkeyhash_hex: str,
        refund_pubkeyhash_hex: str,
        locktime: int,
        use_csv: bool = False,
    ) -> List[str]:
        timelock_op = "OP_CHECKSEQUENCEVERIFY" if use_csv else "OP_CHECKLOCKTIMEVERIFY"
        return [
            "OP_IF",
            "OP_SHA256",
            secret_hash_hex,
            "OP_EQUALVERIFY",
            "OP_DUP",
            "OP_HASH160",
            recipient_pubkeyhash_hex,
            "OP_EQUALVERIFY",
            "OP_CHECKSIG",
            "OP_ELSE",
            str(locktime),
            timelock_op,
            "OP_DROP",
            "OP_DUP",
            "OP_HASH160",
            refund_pubkeyhash_hex,
            "OP_EQUALVERIFY",
            "OP_CHECKSIG",
            "OP_ENDIF",
        ]

    def get_fee_rate(self, conf_target: int = 2) -> Optional[int]:
        # Default relay/priority fee rate in base units per kB
        return 1000
