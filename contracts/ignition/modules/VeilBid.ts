import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Official Zama cUSDCMock (ERC-7984) on BNB Smart Chain Testnet (Chain ID 97)
const DEFAULT_BSC_TESTNET_CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';

export default buildModule('VeilBidModule', (m) => {
  const tokenAddress = m.getParameter('settlementToken', DEFAULT_BSC_TESTNET_CUSDC);
  const veilBid = m.contract('VeilBid', [tokenAddress]);
  return { veilBid };
});
