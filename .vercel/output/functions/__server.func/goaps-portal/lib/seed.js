"use strict";

const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const master = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "data", "master.json"), "utf8")
);

function lookupLabel(list, code, fallback = "") {
  if (!code || code === "-1" || code === "false" || !Array.isArray(list)) {
    return fallback || (code && code !== "-1" ? String(code) : "");
  }
  const hit = list.find((item) => Array.isArray(item) && String(item[0]) === String(code));
  return hit ? hit[1] : (fallback || String(code));
}

function makeFingerprint(applicationId) {
  return crypto
    .createHash("sha256")
    .update(`GATE2025-${applicationId}`)
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
}

function computeApplicationFee(user, portalStage = 2) {
  const isConcessional =
    user.gender === "Female" ||
    user.category === "3" || // SC
    user.category === "4" || // ST
    user.pwd === true ||
    user.pwd === "true";
  const basePerPaper = isConcessional ? 900 : 1800;
  const lateFee = Number(portalStage) === 3 ? 500 : 0;
  const papers = Number(user.noOfPapers) === 2 ? 2 : 1;
  return (basePerPaper + lateFee) * papers;
}

function computeAddPaperFee(user, portalStage = 2) {
  const isConcessional =
    user.gender === "Female" ||
    user.category === "3" ||
    user.category === "4" ||
    user.pwd === true ||
    user.pwd === "true";
  const basePerPaper = isConcessional ? 900 : 1800;
  const lateFee = Number(portalStage) === 3 ? 500 : 0;
  return basePerPaper + lateFee;
}

function defaultBaseApplication(overrides = {}) {
  const firstName = overrides.firstName || "Aarav";
  const middleName = overrides.middleName || "";
  const lastName = overrides.lastName || "Sharma";
  const applicantName =
    overrides.applicantName ||
    [firstName, middleName, lastName].filter(Boolean).join(" ").trim();
  const appId = overrides.applicationId || "G25NEW0001";
  const dobDay = overrides.dobDay || "15";
  const dobMonth = overrides.dobMonth || "8";
  const dobYear = overrides.dobYear || "2002";

  const base = {
    applicationId: appId,
    password: overrides.password || "Gate@2025",
    firstName,
    middleName,
    lastName,
    applicantName,
    nameConfirm: true,
    email: overrides.email || `${appId.toLowerCase()}@example.edu.in`,
    countryCode: overrides.countryCode || "91",
    mobileNo: overrides.mobileNo || "9876543210",
    emailVerified: overrides.emailVerified ?? false,
    mobileVerified: overrides.mobileVerified ?? false,
    statusId: overrides.statusId ?? 0,
    statusMessage: overrides.statusMessage || "Application under process",
    appStage: overrides.appStage ?? 2,

    // Exam details
    noOfPapers: overrides.noOfPapers ?? 1,
    gatePaper: overrides.gatePaper || "CS",
    gateSubpaper: overrides.gateSubpaper || "",
    gateSubPaper: overrides.gateSubpaper || "",
    gatePaper2: overrides.gatePaper2 || "",
    gateSubpaper2: overrides.gateSubpaper2 || "",
    gateSubPaper2: overrides.gateSubpaper2 || "",
    paperChanged: overrides.paperChanged ?? false,
    examCountry: overrides.examCountry || "1",
    examCity1: overrides.examCity1 || "149", // New Delhi
    examCity2: overrides.examCity2 || "152", // Noida (NCR)
    examCity3: overrides.examCity3 || "91",  // Gurugram (NCR)

    // Personal details
    dobDay,
    dobMonth,
    dobYear,
    dob: `${String(dobDay).padStart(2, "0")}-${String(dobMonth).padStart(2, "0")}-${dobYear}`,
    gender: overrides.gender || "Male",
    nationality: overrides.nationality || "Indian",
    nationalityValue: overrides.nationalityValue || "IN",
    category: overrides.category || "1", // GEN
    pwd: overrides.pwd ?? false,
    disability: overrides.disability || "",
    pwdCategory: overrides.pwdCategory || "",
    pwdPercent: overrides.pwdPercent || "",
    pwdUDID: overrides.pwdUDID || "",
    dyslexic: overrides.dyslexic ?? false,
    compensatoryTime: overrides.compensatoryTime ?? false,
    visuallyImpaired: overrides.visuallyImpaired ?? false,
    staircaseAbility: overrides.staircaseAbility ?? true,
    permAddressCountry: overrides.permAddressCountry || "1",
    permAddressState: overrides.permAddressState || "DL",
    idProof: overrides.idProof || "5",
    idProofNo: overrides.idProofNo || "987654321098",
    parentName: overrides.parentName || "Rajesh Sharma",
    parentRelation: overrides.parentRelation || "Father",
    nationalityParent: overrides.nationalityParent || "Indian",
    nationalityParentValue: overrides.nationalityParentValue || "IN",
    parentMobileCountryCode: overrides.parentMobileCountryCode || "91",
    parentMobileNumber: overrides.parentMobileNumber || "9811122233",

    // Correspondence address
    corrAddrCountry: overrides.corrAddrCountry || "1",
    corrAddrState: overrides.corrAddrState || "DL",
    corrAddrLine1: overrides.corrAddrLine1 || "Hostel Block 4, IIT Campus Road",
    corrAddrLine2: overrides.corrAddrLine2 || "Hauz Khas",
    corrAddrLine3: overrides.corrAddrLine3 || "South Delhi",
    corrAddrCity: overrides.corrAddrCity || "New Delhi",
    corrAddrPincode: overrides.corrAddrPincode || "110016",

    // Qualifying degree details
    qualifyingDegree: overrides.qualifyingDegree || "2", // B.Tech.
    disciplineOfQualifyingDegree: overrides.disciplineOfQualifyingDegree || "34", // Computer Science and Engg.
    degreeCompleted: overrides.degreeCompleted ?? true,
    yearOfQualifyingDegree: overrides.yearOfQualifyingDegree || "2024",
    collegeCountry: overrides.collegeCountry || "1",
    qualDegreeState: overrides.qualDegreeState || "DL",
    qualDegreeCity: overrides.qualDegreeCity || "New Delhi",
    qualRegistrationNo: overrides.qualRegistrationNo || "2020CS10421",
    collegePinCode: overrides.collegePinCode || "110016",
    collegeName: overrides.collegeName || "Indian Institute of Technology Delhi",
    universityName: overrides.universityName || "Indian Institute of Technology Delhi",

    // Upload flags
    photographUploaded: overrides.photographUploaded ?? false,
    signatureUploaded: overrides.signatureUploaded ?? false,
    photoIdUploaded: overrides.photoIdUploaded ?? false,
    categoryCertUploaded: overrides.categoryCertUploaded ?? false,
    pwdCertUploaded: overrides.pwdCertUploaded ?? false,
    pwdUDIDUploaded: overrides.pwdUDIDUploaded ?? false,
    dyslexicCertUploaded: overrides.dyslexicCertUploaded ?? false,
    compensatoryTimeAppendix1Uploaded: overrides.compensatoryTimeAppendix1Uploaded ?? false,
    scribeFormFilled: overrides.scribeFormFilled ?? false,
    changeNameDocUploaded: overrides.changeNameDocUploaded ?? false,
    changeDobDocUploaded: overrides.changeDobDocUploaded ?? false,

    sourceOfInformation: overrides.sourceOfInformation || "Internet Search",
    otherSourceOfInfoText: overrides.otherSourceOfInfoText || "",
    declarationAccepted: overrides.declarationAccepted ?? false,

    // Fee & Payment
    appFee: overrides.appFee ?? 1800,
    partialFee: overrides.partialFee ?? 0,
    duphash: overrides.duphash || makeFingerprint(appId),

    // Post-submit collections
    defects: overrides.defects || [],
    scribeInfo: overrides.scribeInfo || null,
    admitCards: overrides.admitCards || [],
    responses: overrides.responses || [],
    contestedQuestions: overrides.contestedQuestions || [],
    results: overrides.results || [],
    pendingAction: overrides.pendingAction || null,
    lastPayment: overrides.lastPayment || null,
    payments: overrides.payments || [],
    uploadedFiles: overrides.uploadedFiles || {},
  };

  return base;
}

function createInitialDB() {
  const users = {};

  // 1. Fresh registered applicant (Declaration -> Application Filing -> Payment)
  users.G25NEW0001 = defaultBaseApplication({
    applicationId: "G25NEW0001",
    firstName: "Aarav",
    lastName: "Sharma",
    email: "aarav.sharma@gate2025.demo",
    mobileNo: "9810000001",
    emailVerified: false,
    mobileVerified: false,
    statusId: 0,
    statusMessage: "Declaration pending. Click Start Filling Application Form.",
    appStage: 2,
    gatePaper: "CS",
    noOfPapers: 1,
  });

  // 2. Applicant with defects marked (Defect Rectification)
  users.G25DEF0002 = defaultBaseApplication({
    applicationId: "G25DEF0002",
    firstName: "Priya",
    lastName: "Verma",
    email: "priya.verma@gate2025.demo",
    mobileNo: "9810000002",
    gender: "Female",
    category: "3", // SC
    pwd: true,
    disability: "16", // Locomotor disability
    pwdCategory: "A",
    pwdPercent: "45",
    pwdUDID: "DL0123456789012345",
    compensatoryTime: false,
    visuallyImpaired: false,
    emailVerified: true,
    mobileVerified: true,
    declarationAccepted: true,
    statusId: 25,
    statusMessage: "Defect(s) found in your application. Please rectify immediately.",
    appStage: 4,
    gatePaper: "EC",
    noOfPapers: 1,
    photographUploaded: true,
    signatureUploaded: true,
    photoIdUploaded: true,
    categoryCertUploaded: true,
    pwdCertUploaded: true,
    pwdUDIDUploaded: true,
    appFee: 900,
    defects: [
      {
        defectId: "1",
        defectName: "Photograph defect",
        defectComment: "Photograph background is not white or face coverage is below 60%. Upload a clear passport photo with white background.",
      },
      {
        defectId: "4",
        defectName: "Category certificate defect",
        defectComment: "Uploaded SC/ST certificate PDF is blurred or missing competent authority seal. Re-upload a legible scan.",
      },
    ],
  });

  // 3. PwD Verified Applicant during Change Exam Data / Add Paper / Scribe / Compensatory Time window
  users.G25EDIT0003 = defaultBaseApplication({
    applicationId: "G25EDIT0003",
    firstName: "Rohan",
    lastName: "Kulkarni",
    email: "rohan.kulkarni@gate2025.demo",
    mobileNo: "9810000003",
    gender: "Male",
    category: "1",
    pwd: true,
    disability: "1", // Blindness
    pwdCategory: "A",
    pwdPercent: "60",
    pwdUDID: "MH0987654321098765",
    compensatoryTime: true,
    visuallyImpaired: true,
    staircaseAbility: false,
    emailVerified: true,
    mobileVerified: true,
    declarationAccepted: true,
    statusId: 30, // Verified (>=25 unlocks changeData, >=13 unlocks addPaper, scribe, CT)
    statusMessage: "Application verified and accepted. Data modification & PwD facilities window open.",
    appStage: 11, // UX.CHANGE_EXAM_DATA (11)
    gatePaper: "CS",
    noOfPapers: 1,
    photographUploaded: true,
    signatureUploaded: true,
    photoIdUploaded: true,
    pwdCertUploaded: true,
    pwdUDIDUploaded: true,
    compensatoryTimeAppendix1Uploaded: false,
    scribeFormFilled: false,
    appFee: 900,
    examCity1: "145", // Mumbai
    examCity2: "167", // Pune
    examCity3: "149", // Navi Mumbai -> let's pick valid city ID
    permAddressCountry: "1",
    permAddressState: "MH",
    corrAddrCountry: "1",
    corrAddrState: "MH",
    corrAddrCity: "Pune",
    corrAddrPincode: "411004",
    qualDegreeState: "MH",
    qualDegreeCity: "Pune",
    collegeName: "COEP Technological University",
    universityName: "Savitribai Phule Pune University",
  });

  // 4. Two-Paper Applicant during Change Paper window
  users.G25CHG0004 = defaultBaseApplication({
    applicationId: "G25CHG0004",
    firstName: "Ananya",
    lastName: "Iyer",
    email: "ananya.iyer@gate2025.demo",
    mobileNo: "9810000004",
    gender: "Female",
    category: "1",
    emailVerified: true,
    mobileVerified: true,
    declarationAccepted: true,
    statusId: 30,
    statusMessage: "Application verified and accepted (2 Papers). Second paper change window open.",
    appStage: 11, // UX.CHANGE_EXAM_DATA (11)
    gatePaper: "EC",
    gatePaper2: "EE",
    noOfPapers: 2,
    paperChanged: false,
    photographUploaded: true,
    signatureUploaded: true,
    photoIdUploaded: true,
    appFee: 1800,
    examCity1: "47",  // Bengaluru
    examCity2: "59",  // Chennai
    examCity3: "100", // Hyderabad
    permAddressState: "KA",
    corrAddrState: "KA",
    corrAddrCity: "Bengaluru",
    corrAddrPincode: "560012",
    qualDegreeState: "KA",
    qualDegreeCity: "Bengaluru",
    qualifyingDegree: "2",
    disciplineOfQualifyingDegree: "42",
    collegeName: "Indian Institute of Science",
    universityName: "IISc Bengaluru",
  });

  // 5. Full Result / Score Card / Contest / Admit Card Applicant
  users.G25RES0005 = defaultBaseApplication({
    applicationId: "G25RES0005",
    firstName: "Vikram",
    lastName: "Patel",
    email: "vikram.patel@gate2025.demo",
    mobileNo: "9810000005",
    gender: "Male",
    category: "2", // OBC-NCL
    emailVerified: true,
    mobileVerified: true,
    declarationAccepted: true,
    statusId: 50, // Score card eligible (and >45 result, >=40 admit card & responses)
    statusMessage: "GATE 2025 Results Declared. Scorecard download enabled (Pay & Download Score Card stage).",
    appStage: 32, // UX.PAY_N_DOWNLOAD_SCORE_CARD
    gatePaper: "CS",
    gatePaper2: "EC",
    noOfPapers: 2,
    photographUploaded: true,
    signatureUploaded: true,
    photoIdUploaded: true,
    categoryCertUploaded: true,
    appFee: 3600,
    admitCards: [
      {
        registrationId: "CS25S16041123",
        gatePaper: "CS",
        gateSubpaper: "",
        session: "1",
        valid: true,
        examDate: "Saturday, 01 February 2025",
        centreName: "iON Digital Zone iDZ Mathura Road, New Delhi",
      },
      {
        registrationId: "EC25S36041124",
        gatePaper: "EC",
        gateSubpaper: "",
        session: "3",
        valid: true,
        examDate: "Sunday, 02 February 2025",
        centreName: "iON Digital Zone iDZ Sector 62, Noida",
      },
    ],
    responses: [
      {
        registrationId: "CS25S16041123",
        gatePaper: "CS",
        questionPaper: true,
        answerKey: true,
        responseUrl: "/goapsbe/api/auth/file/dlCert?type=response&regId=CS25S16041123",
        tableFormat:
          "<tr><td>CS25S16041123</td><td>1</td><td>MCQ</td><td>GA</td><td>B</td><td>B</td><td>1</td><td>1.00</td><td>Correct</td></tr>" +
          "<tr><td>CS25S16041123</td><td>12</td><td>MCQ</td><td>CS</td><td>C</td><td>C</td><td>2</td><td>2.00</td><td>Correct</td></tr>" +
          "<tr><td>CS25S16041123</td><td>28</td><td>NAT</td><td>CS</td><td>42</td><td>42</td><td>2</td><td>2.00</td><td>Correct</td></tr>",
      },
      {
        registrationId: "EC25S36041124",
        gatePaper: "EC",
        questionPaper: true,
        answerKey: true,
        responseUrl: "/goapsbe/api/auth/file/dlCert?type=response&regId=EC25S36041124",
        tableFormat:
          "<tr><td>EC25S36041124</td><td>1</td><td>MCQ</td><td>GA</td><td>A</td><td>A</td><td>1</td><td>1.00</td><td>Correct</td></tr>" +
          "<tr><td>EC25S36041124</td><td>18</td><td>MSQ</td><td>EC</td><td>A;C</td><td>A;C</td><td>2</td><td>2.00</td><td>Correct</td></tr>",
      },
    ],
    contestedQuestions: [
      {
        applicationId: "G25RES0005",
        requestId: 1,
        gatePaperId: "EC",
        questionId: "14",
        contestText: "Both options (B) and (C) satisfy the small-signal gain condition.",
        supportingDocUploaded: true,
        paymentReceived: true,
      },
    ],
    results: [
      {
        paperCode: "CS",
        paperName: "Computer Science and Information Technology",
        registrationId: "CS25S16041123",
        applicantName: "Vikram Patel",
        gender: "Male",
        parentName: "Rajesh Sharma",
        dob: "15-08-2002",
        displayMarks: "72.67",
        air: "148",
        qualMarksGeneral: "29.2",
        qualMarksOBC: "26.2",
        qualMarksSCSTPwD: "19.4",
        score: "842",
        qualified: true,
        validToDownload: true,
        optionalSectionsExist: false,
        optionalSectionsAnswered: "",
      },
      {
        paperCode: "EC",
        paperName: "Electronics and Communication Engineering",
        registrationId: "EC25S36041124",
        applicantName: "Vikram Patel",
        gender: "Male",
        parentName: "Rajesh Sharma",
        dob: "15-08-2002",
        displayMarks: "68.33",
        air: "215",
        qualMarksGeneral: "29.0",
        qualMarksOBC: "26.1",
        qualMarksSCSTPwD: "19.3",
        score: "795",
        qualified: true,
        validToDownload: true,
        optionalSectionsExist: false,
        optionalSectionsAnswered: "",
      },
    ],
  });

  // 6. Screenshot-matched GATE 2025 CE candidate (manojaguru68@gmail.com / Manoj@123)
  users.R268K80 = defaultBaseApplication({
    applicationId: "R268K80",
    password: "Manoj@123",
    firstName: "MANOJ",
    middleName: "KUMAR",
    lastName: "AGURU",
    applicantName: "MANOJ KUMAR AGURU",
    email: "manojaguru68@gmail.com",
    mobileNo: "9810000006",
    gender: "Male",
    category: "1",
    emailVerified: true,
    mobileVerified: true,
    declarationAccepted: true,
    statusId: 50,
    statusMessage: "Your GATE 2025 results are available for viewing.",
    appStage: 32, // UX.PAY_N_DOWNLOAD_SCORE_CARD
    gatePaper: "CE",
    noOfPapers: 1,
    photographUploaded: true,
    signatureUploaded: true,
    photoIdUploaded: true,
    appFee: 1800,
    duphash: "8742ade1bc9c0c7c03c756e898e77069",
    admitCards: [
      {
        registrationId: "CE25S87401406",
        gatePaper: "CE",
        gateSubpaper: "",
        session: "5",
        valid: true,
        examDate: "Sunday, 16 February 2025",
        centreName: "iON Digital Zone iDZ Mathura Road, New Delhi",
      },
    ],
    responses: [
      {
        registrationId: "CE25S87401406",
        gatePaper: "CE",
        questionPaper: true,
        answerKey: true,
        responseUrl: "/goapsbe/api/auth/file/dlCert?type=response&regId=CE25S87401406",
        tableFormat:
          "<tr><td>CE25S87401406</td><td>1</td><td>MCQ</td><td>GA</td><td>B</td><td>B</td><td>1</td><td>1.00</td><td>Correct</td></tr>" +
          "<tr><td>CE25S87401406</td><td>14</td><td>MCQ</td><td>CE</td><td>A</td><td>A</td><td>2</td><td>2.00</td><td>Correct</td></tr>" +
          "<tr><td>CE25S87401406</td><td>32</td><td>NAT</td><td>CE</td><td>18.5</td><td>18.5</td><td>2</td><td>2.00</td><td>Correct</td></tr>",
      },
    ],
    contestedQuestions: [],
    results: [
      {
        paperCode: "CE",
        paperName: "Civil Engineering",
        registrationId: "CE25S87401406",
        applicantName: "MANOJ KUMAR AGURU",
        gender: "Male",
        parentName: "Rajesh Sharma",
        dob: "15-08-2002",
        displayMarks: "81.89",
        air: "10",
        qualMarksGeneral: "29.2",
        qualMarksOBC: "26.2",
        qualMarksSCSTPwD: "19.4",
        score: "929",
        qualified: true,
        validToDownload: true,
        optionalSectionsExist: false,
        optionalSectionsAnswered: "",
      },
    ],
  });

  // Assign realistic Mumbai/Delhi city lookup check for EDIT0003
  const pune = master.examCitiesList.find((c) => c[1].includes("Pune"));
  const mumbai = master.examCitiesList.find((c) => c[1].includes("Mumbai"));
  const thane = master.examCitiesList.find((c) => c[1].includes("Thane"));
  if (mumbai) users.G25EDIT0003.examCity1 = mumbai[0];
  if (pune) users.G25EDIT0003.examCity2 = pune[0];
  if (thane) users.G25EDIT0003.examCity3 = thane[0];

  return {
    portalStage: 32, // Matches live https://goaps.iitr.ac.in/ out-of-the-box for 0-diff pixel verification
    captchaEnabled: true,
    nextSeq: 1000,
    nextContestId: 2,
    nextTxSeq: 10001,
    users,
    inbox: [],
    transactions: {},
  };
}

function buildViewApplicationData(user) {
  const isIndian = user.nationality === "Indian" || user.nationality === "IN";
  const isParentIndian =
    user.nationalityParent === "Indian" || user.nationalityParent === "IN";
  return {
    ...user,
    nationality: isIndian ? "IN" : user.nationalityValue || user.nationality,
    nationalityValue: isIndian
      ? "Indian"
      : lookupLabel(master.countryCodeList, user.nationalityValue, user.nationality),
    nationalityParent: isParentIndian ? "IN" : user.nationalityParentValue,
    nationalityParentValue: isParentIndian
      ? "Indian"
      : lookupLabel(
          master.countryCodeList,
          user.nationalityParentValue,
          user.nationalityParent
        ),
    category: lookupLabel(master.categoryList, user.category, "GEN"),
    disability:
      user.disability && user.disability !== "-1"
        ? lookupLabel(master.disabiltyList, user.disability)
        : "",
    idProof: lookupLabel(master.idProofList, user.idProof, "Aadhaar ID"),
    permAddressCountry: lookupLabel(master.countryIdList, user.permAddressCountry, "India"),
    permAddressState: lookupLabel(master.stateList, user.permAddressState, ""),
    corrAddrCountry: lookupLabel(master.countryIdList, user.corrAddrCountry, "India"),
    corrAddrState: lookupLabel(master.stateList, user.corrAddrState, ""),
    collegeCountry: lookupLabel(master.countryIdList, user.collegeCountry, "India"),
    qualDegreeState: lookupLabel(master.stateList, user.qualDegreeState, ""),
    qualifyingDegree: lookupLabel(master.degreeList, user.qualifyingDegree, ""),
    disciplineOfQualifyingDegree: lookupLabel(
      master.degreeDisciplineList,
      user.disciplineOfQualifyingDegree,
      ""
    ),
    gatePaper: lookupLabel(master.paperList, user.gatePaper, ""),
    gateSubPaper:
      user.gateSubpaper && user.gateSubpaper !== "-1"
        ? lookupLabel(master.subPaperList[user.gatePaper], user.gateSubpaper, "")
        : "",
    gatePaper2:
      user.gatePaper2 && user.gatePaper2 !== "-1"
        ? lookupLabel(master.paperList, user.gatePaper2, "")
        : "",
    gateSubPaper2:
      user.gateSubpaper2 && user.gateSubpaper2 !== "-1"
        ? lookupLabel(master.subPaperList[user.gatePaper2], user.gateSubpaper2, "")
        : "",
    examCity1: lookupLabel(master.examCitiesList, user.examCity1, ""),
    examCity2: lookupLabel(master.examCitiesList, user.examCity2, ""),
    examCity3: lookupLabel(master.examCitiesList, user.examCity3, ""),
  };
}

function buildApplicationPayload(user, isViewApplication = false) {
  if (isViewApplication) {
    return buildViewApplicationData(user);
  }
  const cleanOpt = (v) => (!v || v === "-1" ? "" : v);
  return {
    ...user,
    examCountry: user.examCountry || "1",
    gateSubpaper: cleanOpt(user.gateSubpaper),
    gateSubPaper: cleanOpt(user.gateSubpaper),
    gatePaper2: cleanOpt(user.gatePaper2),
    gateSubpaper2: cleanOpt(user.gateSubpaper2),
    gateSubPaper2: cleanOpt(user.gateSubpaper2),
    disability: cleanOpt(user.disability),
    pwdCategory: cleanOpt(user.pwdCategory),
    countryCodeList: master.countryCodeList,
    countryIdList: master.countryIdList,
    stateList: master.stateList,
    categoryList: master.categoryList,
    disabiltyList: master.disabiltyList,
    pwdCategoryList: master.pwdCategoryList,
    idProofList: master.idProofList,
    parentRelationList: master.parentRelationList,
    degreeList: master.degreeList,
    degreeDisciplineList: master.degreeDisciplineList,
    sourceInfoList: master.sourceInfoList,
  };
}

module.exports = {
  master,
  lookupLabel,
  makeFingerprint,
  computeApplicationFee,
  computeAddPaperFee,
  defaultBaseApplication,
  createInitialDB,
  buildViewApplicationData,
  buildApplicationPayload,
};
